import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { and, asc, desc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/index.js";
import { cases, humanReviews, payments, reviewVersions } from "../db/schema.js";
import { user } from "../db/auth-schema.js";
import { requireAdmin, requireReviewer } from "../middleware/auth.js";
import { sendErrorResponse } from "../utils/errors.js";
import { ErrorCode } from "../types/index.js";
import { paidCallsByCase, type PaidCall } from "../utils/calls.js";
import { caseName, documentsByCase } from "../utils/cases.js";
import { getDocumentUrl } from "../utils/s3.js";
import { runPolicyAnalysis } from "../utils/ai-analysis.js";
import { sendReviewDeliveredEmail, sendReviewUpdatedEmail } from "../utils/email.js";
import { refundReviewPayment } from "../utils/stripe.js";
import type { Transaction } from "../utils/roles.js";

const iso = (d: Date | null | undefined) => d?.toISOString() ?? undefined;

const STATUS_VALUES = ["pending", "queued", "in_progress", "completed", "cancelled"] as const;

type IntakeAnswers = {
  policyType?: string;
  state?: string;
  carrier?: string;
  propertyDetails?: string;
  claimsHistory?: string;
  concerns?: string;
};

/** Turn the intake answers into plain text for the AI draft prompt. */
function intakeToContext(intake: IntakeAnswers | null | undefined): string | undefined {
  if (!intake) return undefined;
  const lines = [
    intake.policyType && `Policy type: ${intake.policyType}`,
    intake.state && `State: ${intake.state}`,
    intake.carrier && `Carrier: ${intake.carrier}`,
    intake.propertyDetails && `Property details: ${intake.propertyDetails}`,
    intake.claimsHistory && `Claims history: ${intake.claimsHistory}`,
    intake.concerns && `Specific concerns: ${intake.concerns}`,
  ].filter(Boolean);
  return lines.length ? lines.join("\n") : undefined;
}

/** What the queue shows about a paid call. */
const callSummary = (call: PaidCall | undefined) =>
  call && {
    id: call.id,
    claimedBy: call.claimer ?? undefined,
    scheduledAt: iso(call.scheduledAt),
    completedAt: iso(call.completedAt),
  };

const callDetails = (call: PaidCall | undefined) =>
  call && {
    ...callSummary(call),
    attempts: call.attempts.map((a) => ({
      id: a.id,
      outcome: a.outcome,
      leftMessage: a.leftMessage,
      durationMinutes: a.durationMinutes ?? undefined,
      notes: a.notes,
      madeBy: a.madeByName ?? undefined,
      madeAt: a.madeAt.toISOString(),
    })),
  };

async function loadReview(reviewId: string) {
  const [row] = await db
    .select({ review: humanReviews, case: cases, customerName: user.name, customerEmail: user.email })
    .from(humanReviews)
    .innerJoin(cases, eq(humanReviews.caseId, cases.id))
    .innerJoin(user, eq(cases.userId, user.id))
    .where(eq(humanReviews.id, reviewId))
    .limit(1);
  if (!row) return undefined;
  const documents = (await documentsByCase([row.case.id])).get(row.case.id)!;
  return { ...row, documents, name: caseName(documents) };
}

const hasText = (s: string | null | undefined): s is string => !!s?.trim();

/** Lock the review so saving, delivering and publishing it happen one after another. */
async function lockReview(tx: Transaction, id: string) {
  const [review] = await tx.select().from(humanReviews).where(eq(humanReviews.id, id)).for("update");
  return review;
}

async function latestVersion(tx: Transaction, reviewId: string) {
  const [latest] = await tx
    .select()
    .from(reviewVersions)
    .where(eq(reviewVersions.humanReviewId, reviewId))
    .orderBy(desc(reviewVersions.version))
    .limit(1);
  return latest;
}

/** Published versions of a review, newest first. */
async function listVersions(reviewId: string) {
  const rows = await db
    .select({ version: reviewVersions, publisher: user.name, publisherEmail: user.email })
    .from(reviewVersions)
    .leftJoin(user, eq(reviewVersions.publishedBy, user.id))
    .where(eq(reviewVersions.humanReviewId, reviewId))
    .orderBy(desc(reviewVersions.version));
  return rows.map(({ version, publisher, publisherEmail }) => ({
    version: version.version,
    assessment: version.assessment,
    publishedAt: version.publishedAt.toISOString(),
    publishedBy: publisher || publisherEmail || undefined,
  }));
}

/** GET /api/admin/reviews?status= — reviewer queue, earliest due date first. Unpaid reviews are hidden by default. */
async function listQueue(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireReviewer(request, reply);
    if (!request.user) return;

    const { status } = request.query as { status?: string };
    let where = ne(humanReviews.status, "pending");
    if (status) {
      if (!(STATUS_VALUES as readonly string[]).includes(status)) {
        return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, `status must be one of: ${STATUS_VALUES.join(", ")}`);
      }
      where = eq(humanReviews.status, status as (typeof STATUS_VALUES)[number]);
    }

    const rows = await db
      .select({ review: humanReviews, customerName: user.name, customerEmail: user.email })
      .from(humanReviews)
      .innerJoin(cases, eq(humanReviews.caseId, cases.id))
      .innerJoin(user, eq(cases.userId, user.id))
      .where(where)
      .orderBy(asc(humanReviews.dueAt), desc(humanReviews.createdAt));
    const caseIds = [...new Set(rows.map((r) => r.review.caseId))];
    const documents = await documentsByCase(caseIds);
    const paidCalls = await paidCallsByCase(caseIds);

    return reply.status(200).send({
      reviews: rows.map((r) => ({
        id: r.review.id,
        status: r.review.status,
        name: caseName(documents.get(r.review.caseId)!),
        customerName: r.customerName,
        customerEmail: r.customerEmail,
        paidAt: iso(r.review.paidAt),
        dueAt: iso(r.review.dueAt),
        completedAt: iso(r.review.completedAt),
        call: callSummary(paidCalls.get(r.review.caseId)),
      })),
      total: rows.length,
    });
  } catch (error) {
    request.log.error(error, "Error listing review queue");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to fetch review queue");
  }
}

/** GET /api/admin/history — every paid review and who delivered it, most recently paid first. Admins only. */
async function listHistory(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireAdmin(request, reply);
    if (!request.user) return;

    // Nobody is recorded as working on a review, so its reviewer is whoever published the delivered version.
    const rows = await db
      .select({
        review: humanReviews,
        customerName: user.name,
        customerEmail: user.email,
        publisherId: reviewVersions.publishedBy,
      })
      .from(humanReviews)
      .innerJoin(cases, eq(humanReviews.caseId, cases.id))
      .innerJoin(user, eq(cases.userId, user.id))
      .leftJoin(reviewVersions, and(eq(reviewVersions.humanReviewId, humanReviews.id), eq(reviewVersions.version, 1)))
      .where(isNotNull(humanReviews.paidAt))
      .orderBy(desc(humanReviews.paidAt));
    const caseIds = [...new Set(rows.map((r) => r.review.caseId))];
    const documents = await documentsByCase(caseIds);
    const paidCalls = await paidCallsByCase(caseIds);
    const publisherIds = [...new Set(rows.flatMap((r) => r.publisherId ?? []))];
    const publishers = publisherIds.length
      ? await db.select({ id: user.id, name: user.name, email: user.email }).from(user).where(inArray(user.id, publisherIds))
      : [];
    const reviewers = new Map(publishers.map((p) => [p.id, { id: p.id, name: p.name || p.email }]));

    return reply.status(200).send({
      reviews: rows.map((r) => {
        const files = documents.get(r.review.caseId)!;
        return {
          id: r.review.id,
          status: r.review.status,
          name: caseName(files),
          // Every file, so that searching finds more than the first one
          fileNames: files.map((d) => d.originalFileName),
          customerName: r.customerName,
          customerEmail: r.customerEmail,
          reviewer: r.publisherId ? reviewers.get(r.publisherId) : undefined,
          paidAt: iso(r.review.paidAt),
          completedAt: iso(r.review.completedAt),
          call: callSummary(paidCalls.get(r.review.caseId)),
        };
      }),
    });
  } catch (error) {
    request.log.error(error, "Error listing review history");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to fetch review history");
  }
}

/** The other paid or cancelled requests of a case, newest first. */
async function otherReviews(caseId: string, reviewId: string) {
  const rows = await db
    .select()
    .from(humanReviews)
    .where(and(eq(humanReviews.caseId, caseId), ne(humanReviews.id, reviewId), ne(humanReviews.status, "pending")))
    .orderBy(desc(humanReviews.createdAt));
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    requestedAt: r.requestedAt.toISOString(),
    completedAt: iso(r.completedAt),
  }));
}

async function casePayments(caseId: string) {
  const rows = await db.select().from(payments).where(eq(payments.caseId, caseId)).orderBy(desc(payments.createdAt));
  return rows.map((p) => ({
    id: p.id,
    type: p.type,
    status: p.status,
    amountCents: p.amount,
    createdAt: p.createdAt.toISOString(),
  }));
}

/** GET /api/admin/reviews/:id */
async function getReviewAdmin(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireReviewer(request, reply);
    if (!request.user) return;
    const { id } = request.params as { id: string };

    const row = await loadReview(id);
    if (!row) return sendErrorResponse(reply, 404, ErrorCode.NOT_FOUND, "Review not found");

    return reply.status(200).send({
      id: row.review.id,
      status: row.review.status,
      customer: { name: row.customerName, email: row.customerEmail, phone: row.case.contactPhone ?? undefined },
      name: row.name,
      coverageStart: row.case.coverageStart ?? undefined,
      coverageEnd: row.case.coverageEnd ?? undefined,
      documents: await Promise.all(
        row.documents
          .filter((d) => !d.isDeleted)
          .map(async (d) => ({
            id: d.id,
            name: d.originalFileName,
            fileSize: d.fileSize,
            uploadedAt: d.uploadedAt.toISOString(),
            addedAfterPayment: !!row.review.paidAt && d.uploadedAt > row.review.paidAt,
            url: await getDocumentUrl(d),
          }))
      ),
      // Only the names are left of these
      deletedDocuments: row.documents
        .filter((d) => d.isDeleted)
        .map((d) => ({ id: d.id, name: d.originalFileName, uploadedAt: d.uploadedAt.toISOString() })),
      otherReviews: await otherReviews(row.case.id, id),
      payments: request.user.role === "admin" ? await casePayments(row.case.id) : undefined,
      intake: row.case.intakeAnswers ?? undefined,
      // What the reviewer is working on: unpublished edits if there are any
      assessment: row.review.assessmentDraft ?? row.review.assessment ?? "",
      publishedAssessment: row.review.status === "completed" ? (row.review.assessment ?? "") : undefined,
      assessmentUpdatedAt: iso(row.review.assessmentUpdatedAt),
      versions: await listVersions(id),
      aiDraft: row.review.aiDraft ?? undefined,
      reviewerNotes: row.review.reviewerNotes ?? "",
      requestedAt: row.review.requestedAt.toISOString(),
      paidAt: iso(row.review.paidAt),
      dueAt: iso(row.review.dueAt),
      completedAt: iso(row.review.completedAt),
      call: callDetails((await paidCallsByCase([row.case.id])).get(row.case.id)),
    });
  } catch (error) {
    request.log.error(error, "Error fetching review (admin)");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to fetch review");
  }
}

const updateSchema = z.object({
  assessment: z.string().max(100_000).optional(),
  reviewerNotes: z.string().max(20_000).optional(),
});

/**
 * PATCH /api/admin/reviews/:id — save work in progress. First save moves queued -> in_progress.
 * On a delivered review the text is only saved as a draft; publishing is what the customer sees.
 */
async function updateReview(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireReviewer(request, reply);
    if (!request.user) return;
    const { id } = request.params as { id: string };

    const parsed = updateSchema.safeParse(request.body);
    if (!parsed.success) {
      return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, parsed.error.issues[0]?.message ?? "Invalid request");
    }
    const { assessment, reviewerNotes } = parsed.data;

    const result = await db.transaction(async (tx) => {
      const review = await lockReview(tx, id);
      if (!review) return null;
      const { status } = review;
      if (status === "pending" || status === "cancelled") return { status, saved: false };

      const update: Partial<typeof humanReviews.$inferInsert> = { updatedAt: new Date() };
      if (assessment !== undefined) {
        if (status === "completed") update.assessmentDraft = assessment === review.assessment ? null : assessment;
        else update.assessment = assessment;
      }
      if (reviewerNotes !== undefined) update.reviewerNotes = reviewerNotes;
      if (status === "queued") update.status = "in_progress";

      await tx.update(humanReviews).set(update).where(eq(humanReviews.id, id));
      return { status: update.status ?? status, saved: true };
    });
    if (!result) return sendErrorResponse(reply, 404, ErrorCode.NOT_FOUND, "Review not found");
    if (!result.saved) {
      return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, `Cannot edit a ${result.status} review`);
    }
    return reply.status(200).send({ success: true, status: result.status });
  } catch (error) {
    request.log.error(error, "Error updating review");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to save review");
  }
}

/** POST /api/admin/reviews/:id/ai-draft — generate a starting draft for the reviewer. Never touches `assessment`. */
async function generateAiDraft(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireReviewer(request, reply);
    if (!request.user) return;
    const { id } = request.params as { id: string };

    const row = await loadReview(id);
    if (!row) return sendErrorResponse(reply, 404, ErrorCode.NOT_FOUND, "Review not found");
    const documents = row.documents.filter((d) => !d.isDeleted);
    if (documents.length === 0) return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, "The documents for this review no longer exist");

    let draft: string;
    try {
      const result = await runPolicyAnalysis(documents, intakeToContext(row.case.intakeAnswers as IntakeAnswers | null));
      draft = result.text;
    } catch (error) {
      request.log.error(error, "AI draft generation failed");
      const message = error instanceof Error ? error.message : "unknown error";
      return sendErrorResponse(reply, 502, ErrorCode.PROCESSING_ERROR, `AI draft failed: ${message}`);
    }

    await db.update(humanReviews).set({ aiDraft: draft, updatedAt: new Date() }).where(eq(humanReviews.id, id));
    return reply.status(200).send({ aiDraft: draft });
  } catch (error) {
    request.log.error(error, "Error generating AI draft");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to generate draft");
  }
}

/** POST /api/admin/reviews/:id/deliver — publish the assessment to the customer and email them. */
async function deliverReview(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireReviewer(request, reply);
    if (!request.user) return;
    const { id } = request.params as { id: string };

    const row = await loadReview(id);
    if (!row) return sendErrorResponse(reply, 404, ErrorCode.NOT_FOUND, "Review not found");

    const publishedBy = request.user.id;
    // Checked under the lock, so a double-click can't deliver (and email) twice.
    const problem = await db.transaction(async (tx) => {
      const review = await lockReview(tx, id);
      if (review.status === "completed") return { code: 409, message: "Review was already delivered" };
      if (review.status !== "queued" && review.status !== "in_progress") {
        return { code: 400, message: `Cannot deliver a ${review.status} review` };
      }
      if (!hasText(review.assessment)) return { code: 400, message: "Write the assessment before delivering" };

      const now = new Date();
      await tx.update(humanReviews).set({ status: "completed", completedAt: now, updatedAt: now }).where(eq(humanReviews.id, id));
      await tx.insert(reviewVersions).values({ humanReviewId: id, version: 1, assessment: review.assessment, publishedBy, publishedAt: now });
      return null;
    });
    if (problem) return sendErrorResponse(reply, problem.code, ErrorCode.VALIDATION_ERROR, problem.message);

    await sendReviewDeliveredEmail({
      reviewId: id,
      caseId: row.case.id,
      policyName: row.name,
      customerName: row.customerName,
      customerEmail: row.customerEmail,
    });

    return reply.status(200).send({ success: true, status: "completed" });
  } catch (error) {
    request.log.error(error, "Error delivering review");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to deliver review");
  }
}

const publishSchema = z.object({
  assessment: z.string().max(100_000),
  notify: z.boolean().default(true),
});

/** POST /api/admin/reviews/:id/publish — replace the text of a delivered review, optionally emailing the customer. */
async function publishUpdate(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireReviewer(request, reply);
    if (!request.user) return;
    const { id } = request.params as { id: string };
    const publishedBy = request.user.id;

    const parsed = publishSchema.safeParse(request.body);
    if (!parsed.success) {
      return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, parsed.error.issues[0]?.message ?? "Invalid request");
    }
    const { assessment, notify } = parsed.data;
    if (!hasText(assessment)) {
      return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, "A published review can't be empty");
    }

    const row = await loadReview(id);
    if (!row) return sendErrorResponse(reply, 404, ErrorCode.NOT_FOUND, "Review not found");

    const problem = await db.transaction(async (tx) => {
      const review = await lockReview(tx, id);
      if (review.status !== "completed") {
        return { code: 400, message: `Cannot publish an update to a ${review.status} review` };
      }
      // Also what a repeated request (double-click) runs into, so it adds no version and sends no email.
      if (assessment === review.assessment) return { code: 409, message: "There are no changes to publish" };

      const latest = await latestVersion(tx, id);
      let version = latest?.version ?? 0;
      // Keep the text being replaced if it has no version yet: the old release delivered or edited it during a deploy.
      if (hasText(review.assessment) && review.assessment !== latest?.assessment) {
        await tx.insert(reviewVersions).values({
          humanReviewId: id,
          version: ++version,
          assessment: review.assessment,
          publishedAt: review.completedAt ?? review.updatedAt,
        });
      }

      const now = new Date();
      await tx.insert(reviewVersions).values({ humanReviewId: id, version: version + 1, assessment, publishedBy, publishedAt: now });
      await tx
        .update(humanReviews)
        .set({ assessment, assessmentDraft: null, assessmentUpdatedAt: now, updatedAt: now })
        .where(eq(humanReviews.id, id));
      return null;
    });
    if (problem) return sendErrorResponse(reply, problem.code, ErrorCode.VALIDATION_ERROR, problem.message);

    if (notify) {
      await sendReviewUpdatedEmail({
        reviewId: id,
        caseId: row.case.id,
      policyName: row.name,
        customerName: row.customerName,
        customerEmail: row.customerEmail,
      });
    }
    return reply.status(200).send({ success: true });
  } catch (error) {
    request.log.error(error, "Error publishing review update");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to publish update");
  }
}

const refundSchema = z.object({ kind: z.enum(["review", "call"]) });

/** POST /api/admin/reviews/:id/refund — refund the review fee or the call add-on through Stripe. Admins only. */
async function refundReview(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireAdmin(request, reply);
    if (!request.user) return;
    const { id } = request.params as { id: string };
    const parsed = refundSchema.safeParse(request.body);
    if (!parsed.success) {
      return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, "kind must be review or call");
    }
    const result = await refundReviewPayment(id, parsed.data.kind);
    if (!result.ok) {
      return result.code === "not_found"
        ? sendErrorResponse(reply, 404, ErrorCode.NOT_FOUND, result.reason)
        : sendErrorResponse(reply, 502, ErrorCode.PROCESSING_ERROR, result.reason);
    }
    // Not refunded yet = accepted by Stripe but still settling; the refund.updated webhook finishes the job.
    return reply.status(200).send({ refunded: result.state === "refunded" });
  } catch (error) {
    request.log.error(error, "Error refunding review");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to refund");
  }
}

export async function adminReviewsRoutes(fastify: FastifyInstance) {
  fastify.get("/api/admin/history", listHistory);
  fastify.get("/api/admin/reviews", listQueue);
  fastify.get("/api/admin/reviews/:id", getReviewAdmin);
  fastify.patch("/api/admin/reviews/:id", updateReview);
  fastify.post("/api/admin/reviews/:id/ai-draft", generateAiDraft);
  fastify.post("/api/admin/reviews/:id/deliver", deliverReview);
  fastify.post("/api/admin/reviews/:id/publish", publishUpdate);
  fastify.post("/api/admin/reviews/:id/refund", refundReview);
}
