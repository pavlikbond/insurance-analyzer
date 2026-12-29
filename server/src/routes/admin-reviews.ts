import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/index.js";
import { contracts, humanReviews } from "../db/schema.js";
import { user } from "../db/auth-schema.js";
import { requireAdmin, requireReviewer } from "../middleware/auth.js";
import { sendErrorResponse } from "../utils/errors.js";
import { ErrorCode } from "../types/index.js";
import { getPolicyDownloadUrl } from "../utils/s3.js";
import { runPolicyAnalysis } from "../utils/ai-analysis.js";
import { sendReviewDeliveredEmail } from "../utils/email.js";
import { refundReviewPayment } from "../utils/stripe.js";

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

async function loadReview(reviewId: string) {
  const [row] = await db
    .select({
      review: humanReviews,
      policy: contracts,
      customerName: user.name,
      customerEmail: user.email,
    })
    .from(humanReviews)
    .innerJoin(user, eq(humanReviews.userId, user.id))
    .leftJoin(contracts, eq(humanReviews.contractId, contracts.id))
    .where(eq(humanReviews.id, reviewId))
    .limit(1);
  return row;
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
      .select({
        review: humanReviews,
        policyName: contracts.originalFileName,
        customerName: user.name,
        customerEmail: user.email,
      })
      .from(humanReviews)
      .innerJoin(user, eq(humanReviews.userId, user.id))
      .leftJoin(contracts, eq(humanReviews.contractId, contracts.id))
      .where(where)
      .orderBy(asc(humanReviews.dueAt), desc(humanReviews.createdAt));

    return reply.status(200).send({
      reviews: rows.map((r) => ({
        id: r.review.id,
        status: r.review.status,
        policyName: r.policyName ?? "(deleted policy)",
        customerName: r.customerName,
        customerEmail: r.customerEmail,
        paidAt: iso(r.review.paidAt),
        dueAt: iso(r.review.dueAt),
        completedAt: iso(r.review.completedAt),
        callPaid: !!r.review.callPaidAt,
      })),
      total: rows.length,
    });
  } catch (error) {
    request.log.error(error, "Error listing review queue");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to fetch review queue");
  }
}

/** GET /api/admin/reviews/:id */
async function getReviewAdmin(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireReviewer(request, reply);
    if (!request.user) return;
    const { id } = request.params as { id: string };

    const row = await loadReview(id);
    if (!row) return sendErrorResponse(reply, 404, ErrorCode.NOT_FOUND, "Review not found");

    const pdfUrl = row.policy ? await getPolicyDownloadUrl(row.policy.s3Bucket, row.policy.s3Key) : undefined;
    return reply.status(200).send({
      id: row.review.id,
      status: row.review.status,
      customer: { name: row.customerName, email: row.customerEmail, phone: row.review.contactPhone ?? undefined },
      policy: row.policy
        ? {
            id: row.policy.id,
            originalFileName: row.policy.originalFileName,
            coverageStart: row.policy.coverageStart,
            coverageEnd: row.policy.coverageEnd ?? undefined,
            description: row.policy.description ?? undefined,
          }
        : undefined,
      pdfUrl,
      intake: row.review.intakeAnswers ?? undefined,
      assessment: row.review.assessment ?? "",
      aiDraft: row.review.aiDraft ?? undefined,
      reviewerNotes: row.review.reviewerNotes ?? "",
      requestedAt: row.review.requestedAt.toISOString(),
      paidAt: iso(row.review.paidAt),
      dueAt: iso(row.review.dueAt),
      completedAt: iso(row.review.completedAt),
      callPaidAt: iso(row.review.callPaidAt),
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

/** PATCH /api/admin/reviews/:id — save work in progress. First save moves queued -> in_progress. */
async function updateReview(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireReviewer(request, reply);
    if (!request.user) return;
    const { id } = request.params as { id: string };

    const parsed = updateSchema.safeParse(request.body);
    if (!parsed.success) {
      return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, parsed.error.issues[0]?.message ?? "Invalid request");
    }

    const row = await loadReview(id);
    if (!row) return sendErrorResponse(reply, 404, ErrorCode.NOT_FOUND, "Review not found");
    const { status } = row.review;
    if (status === "pending" || status === "cancelled") {
      return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, `Cannot edit a ${status} review`);
    }

    const update: Partial<typeof humanReviews.$inferInsert> = { updatedAt: new Date() };
    if (parsed.data.assessment !== undefined) update.assessment = parsed.data.assessment;
    if (parsed.data.reviewerNotes !== undefined) update.reviewerNotes = parsed.data.reviewerNotes;
    if (status === "queued") update.status = "in_progress";

    await db.update(humanReviews).set(update).where(eq(humanReviews.id, id));
    return reply.status(200).send({ success: true, status: update.status ?? status });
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
    if (!row.policy) return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, "The policy for this review no longer exists");

    let draft: string;
    try {
      const result = await runPolicyAnalysis(row.policy, intakeToContext(row.review.intakeAnswers as IntakeAnswers | null));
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

    if (!["queued", "in_progress"].includes(row.review.status)) {
      return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, `Cannot deliver a ${row.review.status} review`);
    }
    if (!row.review.assessment || row.review.assessment.trim().length === 0) {
      return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, "Write the assessment before delivering");
    }

    const now = new Date();
    // Guarded update so a double-click can't deliver (and email) twice.
    const updated = await db
      .update(humanReviews)
      .set({ status: "completed", completedAt: now, updatedAt: now })
      .where(and(eq(humanReviews.id, id), inArray(humanReviews.status, ["queued", "in_progress"])))
      .returning({ id: humanReviews.id });
    if (updated.length === 0) {
      return sendErrorResponse(reply, 409, ErrorCode.VALIDATION_ERROR, "Review was already delivered");
    }

    await sendReviewDeliveredEmail({
      reviewId: id,
      policyName: row.policy?.originalFileName ?? "your policy",
      customerName: row.customerName,
      customerEmail: row.customerEmail,
    });

    return reply.status(200).send({ success: true, status: "completed" });
  } catch (error) {
    request.log.error(error, "Error delivering review");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to deliver review");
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
  fastify.get("/api/admin/reviews", listQueue);
  fastify.get("/api/admin/reviews/:id", getReviewAdmin);
  fastify.patch("/api/admin/reviews/:id", updateReview);
  fastify.post("/api/admin/reviews/:id/ai-draft", generateAiDraft);
  fastify.post("/api/admin/reviews/:id/deliver", deliverReview);
  fastify.post("/api/admin/reviews/:id/refund", refundReview);
}
