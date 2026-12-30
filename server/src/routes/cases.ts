import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import type { MultipartFile } from "@fastify/multipart";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { and, asc, desc, eq, gt, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { appConfig } from "../config/index.js";
import { db } from "../db/index.js";
import { calls, cases, documents, humanReviews, type Case, type Document } from "../db/schema.js";
import { requireAuth, requireCustomer } from "../middleware/auth.js";
import { ErrorCode } from "../types/index.js";
import { caseName, documentsByCase, getCaseContact, latestReview, MAX_DOCUMENTS, takesDocuments } from "../utils/cases.js";
import { sendDocumentsAddedEmail } from "../utils/email.js";
import { sendErrorResponse } from "../utils/errors.js";
import type { Transaction } from "../utils/roles.js";
import { deleteDocumentFile, getDocumentUrl, s3Client } from "../utils/s3.js";
import { openCheckout, syncCheckoutSession, type OpenCheckoutResult } from "../utils/stripe.js";

type Review = typeof humanReviews.$inferSelect;
type Call = typeof calls.$inferSelect;
type Problem = { code: 400 | 404 | 409; message: string };

const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Documents added within this time of another one are not announced to staff again. */
const QUIET_MS = 10 * 60 * 1000;

export const POLICY_TYPES = [
  "homeowners",
  "condo",
  "renters",
  "landlord",
  "auto",
  "umbrella",
  "commercial",
  "other",
] as const;

const caseSchema = z.object({
  coverageStart: z.iso.date("The coverage start date must be a real date (YYYY-MM-DD)"),
  intake: z.object({
    policyType: z.enum(POLICY_TYPES),
    state: z.string().trim().min(2, "State is required").max(50),
    carrier: z.string().trim().max(200).optional().default(""),
    propertyDetails: z.string().trim().max(2000).optional().default(""),
    claimsHistory: z.string().trim().max(3000).optional().default(""),
    concerns: z.string().trim().max(3000).optional().default(""),
  }),
  contactPhone: z
    .string()
    .trim()
    .max(50)
    .refine((v) => v.replace(/\D/g, "").length >= 7, "A valid phone number is required"),
  contactConsent: z.literal(true, { error: "Consent to be contacted is required" }),
});

const iso = (d: Date | null | undefined) => d?.toISOString() ?? undefined;
const isUuid = (value: string) => z.uuid().safeParse(value).success;

const notFound = (reply: FastifyReply, what = "Case") => sendErrorResponse(reply, 404, ErrorCode.NOT_FOUND, `${what} not found`);
const sendProblem = (reply: FastifyReply, { code, message }: Problem) =>
  sendErrorResponse(reply, code, code === 404 ? ErrorCode.NOT_FOUND : ErrorCode.VALIDATION_ERROR, message);

/** Whether a paid review still needs the documents. */
const isBeingReviewed = (review: Review | undefined) => review?.status === "queued" || review?.status === "in_progress";

/** The signed-in customer's case, or a 404 for anyone else's. */
async function loadOwnCase(request: FastifyRequest, reply: FastifyReply): Promise<Case | null> {
  const { id } = request.params as { id: string };
  const [found] = isUuid(id)
    ? await db
        .select()
        .from(cases)
        .where(and(eq(cases.id, id), eq(cases.userId, request.user!.id)))
        .limit(1)
    : [];
  if (!found) notFound(reply);
  return found ?? null;
}

/** Lock a case, so that changes to its documents, reviews and calls happen one after another. */
async function lockCase(tx: Transaction, id: string) {
  await tx.select({ id: cases.id }).from(cases).where(eq(cases.id, id)).for("update");
}

/** The call that is paid for or waiting for payment, if any. */
async function currentCall(caseId: string, tx: Transaction | typeof db = db): Promise<Call | undefined> {
  const [call] = await tx
    .select()
    .from(calls)
    .where(and(eq(calls.caseId, caseId), ne(calls.status, "refunded")))
    .orderBy(desc(calls.createdAt))
    .limit(1);
  return call;
}

/** Fields safe to show the customer. Never includes aiDraft, assessmentDraft or reviewerNotes. */
function toCustomerCase(found: Case, docs: Document[], review: Review | undefined, call: Call | undefined) {
  const delivered = review?.status === "completed";
  const current = docs.filter((d) => !d.isDeleted);
  const callPaid = call?.status === "paid";
  const unpaid = !review || review.status === "pending" || (review.status === "cancelled" && !review.paidAt);
  return {
    id: found.id,
    name: caseName(docs),
    createdAt: found.createdAt.toISOString(),
    coverageStart: found.coverageStart ?? undefined,
    coverageEnd: found.coverageEnd ?? undefined,
    documents: current.map((d) => ({
      id: d.id,
      name: d.originalFileName,
      fileSize: d.fileSize,
      uploadedAt: d.uploadedAt.toISOString(),
    })),
    review: review && {
      id: review.id,
      status: review.status,
      requestedAt: review.requestedAt.toISOString(),
      paidAt: iso(review.paidAt),
      dueAt: iso(review.dueAt),
      completedAt: iso(review.completedAt),
      // The written assessment is only exposed once the reviewer has delivered it.
      assessment: delivered ? (review.assessment ?? undefined) : undefined,
      assessmentUpdatedAt: delivered ? iso(review.assessmentUpdatedAt) : undefined,
    },
    callPaid,
    bookingUrl: callPaid && appConfig.callBookingUrl ? appConfig.callBookingUrl : undefined,
    // Cases from before the request form was required have no answers for a reviewer to work from
    canPay: unpaid && current.length > 0 && !!found.intakeAnswers,
    canAddDocuments: takesDocuments(review) && current.length < MAX_DOCUMENTS,
  };
}

/** Tell the customer why there is nothing to pay. */
function sendNotPayable(reply: FastifyReply, status: Exclude<OpenCheckoutResult["status"], "open">) {
  const message =
    status === "paid"
      ? "This has already been paid for"
      : "Your payment is still being processed. We'll email you as soon as it's confirmed.";
  return sendErrorResponse(reply, 409, ErrorCode.VALIDATION_ERROR, message);
}

function parseCase(request: FastifyRequest, reply: FastifyReply) {
  const parsed = caseSchema.safeParse(request.body);
  if (!parsed.success) {
    sendErrorResponse(
      reply,
      400,
      ErrorCode.VALIDATION_ERROR,
      parsed.error.issues[0]?.message ?? "Invalid request",
      z.flattenError(parsed.error)
    );
    return null;
  }
  const { coverageStart, intake, contactPhone, contactConsent } = parsed.data;
  const end = new Date(coverageStart); // policies usually last a year
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  return { coverageStart, coverageEnd: end.toISOString().slice(0, 10), intakeAnswers: intake, contactPhone, contactConsent };
}

/** GET /api/pricing — public, so the request form and landing page show the configured prices. */
async function getPricing(_request: FastifyRequest, reply: FastifyReply) {
  return reply.status(200).send({
    reviewPriceCents: appConfig.reviewPriceCents,
    callPriceCents: appConfig.callPriceCents,
    turnaroundDays: appConfig.reviewTurnaroundDays,
  });
}

/** POST /api/cases — the answers of the request form. Its documents are uploaded next, then paid for. */
async function createCase(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireCustomer(request, reply);
    if (!request.user) return;
    const values = parseCase(request, reply);
    if (!values) return;
    const [created] = await db
      .insert(cases)
      .values({ userId: request.user.id, ...values })
      .returning({ id: cases.id });
    return reply.status(201).send({ id: created.id });
  } catch (error) {
    request.log.error(error, "Error creating case");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to create your case");
  }
}

/** PUT /api/cases/:id — change the answers, until the review is paid for. */
async function updateCase(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireCustomer(request, reply);
    if (!request.user) return;
    const own = await loadOwnCase(request, reply);
    if (!own) return;
    const values = parseCase(request, reply);
    if (!values) return;
    const saved = await db.transaction(async (tx) => {
      await lockCase(tx, own.id);
      const review = await latestReview(own.id, tx);
      if (review && review.status !== "pending" && review.status !== "cancelled") return false;
      await tx.update(cases).set({ ...values, updatedAt: new Date() }).where(eq(cases.id, own.id));
      return true;
    });
    if (!saved) return sendProblem(reply, { code: 409, message: "This review has already been paid for" });
    return reply.status(200).send({ id: own.id });
  } catch (error) {
    request.log.error(error, "Error updating case");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to save your answers");
  }
}

/** GET /api/cases */
async function listCases(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireAuth(request, reply);
    if (!request.user) return;

    const own = await db.select().from(cases).where(eq(cases.userId, request.user.id)).orderBy(desc(cases.createdAt));
    const ids = own.map((c) => c.id);
    const docs = await documentsByCase(ids);
    // Oldest first, so the newest of each case is the one left in the map
    const reviews = ids.length
      ? await db.select().from(humanReviews).where(inArray(humanReviews.caseId, ids)).orderBy(asc(humanReviews.createdAt))
      : [];
    const paidCalls = ids.length
      ? await db.select().from(calls).where(and(inArray(calls.caseId, ids), eq(calls.status, "paid")))
      : [];
    const reviewOf = new Map(reviews.map((r) => [r.caseId, r]));
    const callOf = new Map(paidCalls.map((c) => [c.caseId, c]));

    const list = own
      .map((c) => toCustomerCase(c, docs.get(c.id)!, reviewOf.get(c.id), callOf.get(c.id)))
      // A case that was never paid for and has no documents left is one the customer deleted, or never finished creating
      .filter((c) => c.documents.length > 0 || c.review?.paidAt)
      // The list deliberately omits the assessment body
      .map((c) => ({ ...c, review: c.review && { ...c.review, assessment: undefined } }));
    return reply.status(200).send({ cases: list, total: list.length });
  } catch (error) {
    request.log.error(error, "Error listing cases");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to fetch your cases");
  }
}

/** GET /api/cases/:id */
async function getCase(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireAuth(request, reply);
    if (!request.user) return;
    const own = await loadOwnCase(request, reply);
    if (!own) return;

    const docs = (await documentsByCase([own.id])).get(own.id)!;
    const view = toCustomerCase(own, docs, await latestReview(own.id), await currentCall(own.id));
    const urls = new Map(await Promise.all(docs.map(async (d) => [d.id, await getDocumentUrl(d)] as const)));
    return reply.status(200).send({
      ...view,
      documents: view.documents.map((d) => ({ ...d, url: urls.get(d.id) })),
      intake: own.intakeAnswers ?? undefined,
      contactPhone: own.contactPhone ?? undefined,
    });
  } catch (error) {
    request.log.error(error, "Error fetching case");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to fetch your case");
  }
}

/** Why no document can be added to this case right now, or null. */
async function whyNoMoreDocuments(caseId: string, tx: Transaction | typeof db = db): Promise<Problem | null> {
  const review = await latestReview(caseId, tx);
  if (!takesDocuments(review)) {
    const delivered = review?.status === "completed";
    return { code: 409, message: `Documents can't be added once the review is ${delivered ? "delivered" : "cancelled"}` };
  }
  const current = await tx
    .select({ id: documents.id })
    .from(documents)
    .where(and(eq(documents.caseId, caseId), eq(documents.isDeleted, false)));
  return current.length >= MAX_DOCUMENTS ? { code: 409, message: `A case can have at most ${MAX_DOCUMENTS} documents` } : null;
}

/** POST /api/cases/:id/documents — upload one PDF, also after paying. Staff are told if a review is waiting or under way. */
async function addDocument(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireCustomer(request, reply);
    if (!request.user) return;
    const own = await loadOwnCase(request, reply);
    if (!own) return;
    // Checked again when saving, but this avoids storing a file only to delete it
    const early = await whyNoMoreDocuments(own.id);
    if (early) return sendProblem(reply, early);

    let file: MultipartFile | undefined;
    let content: Buffer;
    try {
      file = await request.file({ limits: { fileSize: MAX_FILE_BYTES, files: 1 } });
      if (!file) return sendProblem(reply, { code: 400, message: "No file provided" });
      content = await file.toBuffer();
    } catch (error) {
      const tooLarge = (error as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE";
      return sendProblem(reply, { code: 400, message: tooLarge ? "File size must be less than 10MB" : "Failed to read the file" });
    }
    if (file.mimetype !== "application/pdf") return sendProblem(reply, { code: 400, message: "File must be a PDF" });

    // The key is made here, never taken from the customer
    const fileId = randomUUID();
    const originalFileName = (file.filename || "policy.pdf").slice(-255);
    const stored = {
      s3Bucket: appConfig.aws.bucketName,
      s3Key: `documents/${request.user.id}/${fileId}/${originalFileName.replace(/[^a-zA-Z0-9.-]/g, "_")}`,
    };
    try {
      await s3Client.send(
        new PutObjectCommand({ Bucket: stored.s3Bucket, Key: stored.s3Key, Body: content, ContentType: "application/pdf" })
      );
    } catch (error) {
      request.log.error(error, "S3 upload failed");
      return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to upload file to storage");
    }

    let result: Problem | { saved: Document; announceFor?: string };
    try {
      result = await db.transaction(async (tx) => {
        await lockCase(tx, own.id);
        const problem = await whyNoMoreDocuments(own.id, tx);
        if (problem) return problem;
        const review = await latestReview(own.id, tx);
        const now = new Date();
        let announceFor: string | undefined;
        if (review?.paidAt && isBeingReviewed(review)) {
          // Several files are usually added together: one email is enough
          const since = new Date(Math.max(review.paidAt.getTime(), now.getTime() - QUIET_MS));
          const recent = await tx
            .select({ id: documents.id })
            .from(documents)
            .where(and(eq(documents.caseId, own.id), gt(documents.uploadedAt, since)))
            .limit(1);
          if (recent.length === 0) announceFor = review.id;
        }
        const [saved] = await tx
          .insert(documents)
          .values({ caseId: own.id, fileName: fileId, originalFileName, ...stored, fileSize: content.length, uploadedAt: now })
          .returning();
        return { saved, announceFor };
      });
    } catch (error) {
      await deleteDocumentFile(stored).catch((e: unknown) => request.log.error(e, "Could not remove an unsaved file"));
      throw error;
    }
    if ("code" in result) {
      await deleteDocumentFile(stored).catch((e: unknown) => request.log.error(e, "Could not remove a refused file"));
      return sendProblem(reply, result);
    }
    if (result.announceFor) {
      const contact = await getCaseContact(own.id);
      if (contact) await sendDocumentsAddedEmail({ ...contact, reviewId: result.announceFor });
    }
    return reply.status(201).send({ id: result.saved.id, name: result.saved.originalFileName });
  } catch (error) {
    request.log.error(error, "Error adding document");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to upload the document");
  }
}

/**
 * DELETE /api/cases/:id/documents/:documentId
 * Permanently deletes the PDF and hides the document. The row stays, so a delivered review keeps its name.
 * Refused while a paid review still needs it. Deleting the last one cancels an unpaid review.
 */
async function deleteDocument(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireAuth(request, reply);
    if (!request.user) return;
    const own = await loadOwnCase(request, reply);
    if (!own) return;
    const { documentId } = request.params as { documentId: string };
    if (!isUuid(documentId)) return notFound(reply, "Document");

    const problem = await db.transaction(async (tx): Promise<Problem | null> => {
      // Locking the case stops a review being requested, and locking its reviews stops one being paid for, meanwhile.
      await lockCase(tx, own.id);
      const remaining = await tx
        .select()
        .from(documents)
        .where(and(eq(documents.caseId, own.id), eq(documents.isDeleted, false)));
      const found = remaining.find((d) => d.id === documentId);
      if (!found) return { code: 404, message: "Document not found" };

      const reviews = await tx.select().from(humanReviews).where(eq(humanReviews.caseId, own.id)).for("update");
      if (reviews.some(isBeingReviewed)) {
        return { code: 409, message: "This is being reviewed. You can delete it once the review is delivered." };
      }

      const now = new Date();
      if (remaining.length === 1) {
        await tx
          .update(humanReviews)
          .set({ status: "cancelled", updatedAt: now })
          .where(and(eq(humanReviews.caseId, own.id), eq(humanReviews.status, "pending")));
      }
      await tx.update(documents).set({ isDeleted: true, updatedAt: now }).where(eq(documents.id, found.id));
      // Last, so that a storage error undoes the changes above and the customer can try again.
      await deleteDocumentFile(found);
      return null;
    });
    if (problem) return sendProblem(reply, problem);
    return reply.status(200).send({ success: true });
  } catch (error) {
    request.log.error(error, "Error deleting document");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to delete the document");
  }
}

/** POST /api/cases/:id/checkout — request a review (or go back to an unpaid one) and pay for it. */
async function startReviewCheckout(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireCustomer(request, reply);
    if (!request.user) return;
    const own = await loadOwnCase(request, reply);
    if (!own) return;

    // Locking the case means simultaneous requests get the same review
    const result = await db.transaction(async (tx): Promise<Problem | string> => {
      await lockCase(tx, own.id);
      const review = await latestReview(own.id, tx);
      if (review && review.status !== "pending" && review.status !== "cancelled") {
        return { code: 409, message: "This review has already been paid for" };
      }
      const current = await tx
        .select({ id: documents.id })
        .from(documents)
        .where(and(eq(documents.caseId, own.id), eq(documents.isDeleted, false)));
      if (current.length === 0) return { code: 400, message: "Upload your policy first" };
      if (!own.intakeAnswers) return { code: 400, message: "Fill in the request form first" };
      if (review?.status === "pending") return review.id;
      const [created] = await tx.insert(humanReviews).values({ caseId: own.id }).returning({ id: humanReviews.id });
      return created.id;
    });
    if (typeof result !== "string") return sendProblem(reply, result);

    const docs = (await documentsByCase([own.id])).get(own.id)!;
    const checkout = await openCheckout("review", {
      id: result,
      caseId: own.id,
      customerEmail: request.user.email,
      policyName: caseName(docs),
    });
    if (checkout.status !== "open") return sendNotPayable(reply, checkout.status);
    return reply.status(200).send({ checkoutUrl: checkout.url });
  } catch (error) {
    request.log.error(error, "Error starting review checkout");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to start checkout");
  }
}

/** POST /api/cases/:id/call-checkout — buy the 30-minute call add-on (after delivery). */
async function startCallCheckout(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireCustomer(request, reply);
    if (!request.user) return;
    const own = await loadOwnCase(request, reply);
    if (!own) return;

    const result = await db.transaction(async (tx): Promise<Problem | string> => {
      await lockCase(tx, own.id);
      if ((await latestReview(own.id, tx))?.status !== "completed") {
        return { code: 400, message: "A call can be added once your review is delivered" };
      }
      const call = await currentCall(own.id, tx);
      if (call?.status === "paid") return { code: 400, message: "You've already purchased a call for this review" };
      if (call) return call.id;
      const [created] = await tx.insert(calls).values({ caseId: own.id }).returning({ id: calls.id });
      return created.id;
    });
    if (typeof result !== "string") return sendProblem(reply, result);

    const docs = (await documentsByCase([own.id])).get(own.id)!;
    const checkout = await openCheckout("call", {
      id: result,
      caseId: own.id,
      customerEmail: request.user.email,
      policyName: caseName(docs),
    });
    if (checkout.status !== "open") return sendNotPayable(reply, checkout.status);
    return reply.status(200).send({ checkoutUrl: checkout.url });
  } catch (error) {
    request.log.error(error, "Error starting call checkout");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to start checkout");
  }
}

/**
 * POST /api/cases/:id/sync — pull payment state from Stripe and apply it.
 * Covers the customer landing back on the site before the webhook arrives (and local dev without the webhook).
 */
async function syncCase(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireAuth(request, reply);
    if (!request.user) return;
    const own = await loadOwnCase(request, reply);
    if (!own) return;

    const reviewSession = (await latestReview(own.id))?.checkoutSessionId;
    const callSession = (await currentCall(own.id))?.checkoutSessionId;
    const review = reviewSession ? await syncCheckoutSession(reviewSession) : undefined;
    const call = callSession ? await syncCheckoutSession(callSession) : undefined;

    return reply.status(200).send({
      status: (await latestReview(own.id))?.status,
      callPaid: (await currentCall(own.id))?.status === "paid",
      // Submitted with a delayed payment method and not settled yet
      reviewProcessing: review?.payment === "processing",
      callProcessing: call?.payment === "processing",
    });
  } catch (error) {
    request.log.error(error, "Error syncing case");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to sync payment status");
  }
}

/** GET /api/reviews/:id — which case a review belongs to, for links in emails sent before cases existed. */
async function findCaseOfReview(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireAuth(request, reply);
    if (!request.user) return;
    const { id } = request.params as { id: string };
    const [row] = isUuid(id)
      ? await db
          .select({ caseId: cases.id })
          .from(humanReviews)
          .innerJoin(cases, eq(humanReviews.caseId, cases.id))
          .where(and(eq(humanReviews.id, id), eq(cases.userId, request.user.id)))
          .limit(1)
      : [];
    if (!row) return notFound(reply, "Review");
    return reply.status(200).send(row);
  } catch (error) {
    request.log.error(error, "Error finding the case of a review");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to fetch review");
  }
}

export async function casesRoutes(fastify: FastifyInstance) {
  fastify.get("/api/pricing", getPricing);
  fastify.get("/api/cases", listCases);
  fastify.post("/api/cases", createCase);
  fastify.get("/api/cases/:id", getCase);
  fastify.put("/api/cases/:id", updateCase);
  fastify.post("/api/cases/:id/documents", addDocument);
  fastify.delete("/api/cases/:id/documents/:documentId", deleteDocument);
  fastify.post("/api/cases/:id/checkout", startReviewCheckout);
  fastify.post("/api/cases/:id/call-checkout", startCallCheckout);
  fastify.post("/api/cases/:id/sync", syncCase);
  fastify.get("/api/reviews/:id", findCaseOfReview);
}
