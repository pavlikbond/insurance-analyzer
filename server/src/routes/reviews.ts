import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { and, desc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { appConfig } from "../config/index.js";
import { db } from "../db/index.js";
import { contracts, humanReviews } from "../db/schema.js";
import { requireAuth, requireCustomer } from "../middleware/auth.js";
import { sendErrorResponse } from "../utils/errors.js";
import { ErrorCode } from "../types/index.js";
import { getPolicyDownloadUrl } from "../utils/s3.js";
import { openCheckout, syncCheckoutSession, type OpenCheckoutResult } from "../utils/stripe.js";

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

const intakeSchema = z.object({
  policyType: z.enum(POLICY_TYPES),
  state: z.string().trim().min(2, "State is required").max(50),
  carrier: z.string().trim().max(200).optional().default(""),
  propertyDetails: z.string().trim().max(2000).optional().default(""),
  claimsHistory: z.string().trim().max(3000).optional().default(""),
  concerns: z.string().trim().max(3000).optional().default(""),
});

const createReviewSchema = z.object({
  policyId: z.string().uuid(),
  intake: intakeSchema,
  contactPhone: z
    .string()
    .trim()
    .max(50)
    .refine((v) => v.replace(/\D/g, "").length >= 7, "A valid phone number is required"),
  contactConsent: z.literal(true, { error: "Consent to be contacted is required" }),
});

const iso = (d: Date | null | undefined) => d?.toISOString() ?? undefined;

/** Fields safe to show the customer. Never includes aiDraft or reviewerNotes. */
function toCustomerReview(
  review: typeof humanReviews.$inferSelect,
  policy: { id: string; originalFileName: string; coverageStart: string; coverageEnd: string | null } | null
) {
  const delivered = review.status === "completed";
  return {
    id: review.id,
    status: review.status,
    policy: policy
      ? {
          id: policy.id,
          originalFileName: policy.originalFileName,
          coverageStart: policy.coverageStart,
          coverageEnd: policy.coverageEnd ?? undefined,
        }
      : undefined,
    requestedAt: review.requestedAt.toISOString(),
    paidAt: iso(review.paidAt),
    dueAt: iso(review.dueAt),
    completedAt: iso(review.completedAt),
    // The written assessment is only exposed once the reviewer has delivered it.
    assessment: delivered ? (review.assessment ?? undefined) : undefined,
    assessmentUpdatedAt: delivered ? iso(review.assessmentUpdatedAt) : undefined,
    callPaid: !!review.callPaidAt,
    callPaidAt: iso(review.callPaidAt),
    bookingUrl: review.callPaidAt && appConfig.callBookingUrl ? appConfig.callBookingUrl : undefined,
  };
}

async function loadOwnReview(request: FastifyRequest, reply: FastifyReply, reviewId: string) {
  const user = request.user!;
  const [row] = await db
    .select({ review: humanReviews, policy: contracts })
    .from(humanReviews)
    .leftJoin(contracts, eq(humanReviews.contractId, contracts.id))
    .where(and(eq(humanReviews.id, reviewId), eq(humanReviews.userId, user.id)))
    .limit(1);
  if (!row) {
    sendErrorResponse(reply, 404, ErrorCode.NOT_FOUND, "Review not found");
    return null;
  }
  return row;
}

/** Tell the customer why there is nothing to pay. */
function sendNotPayable(reply: FastifyReply, status: Exclude<OpenCheckoutResult["status"], "open">) {
  const message =
    status === "paid"
      ? "This has already been paid for"
      : "Your payment is still being processed. We'll email you as soon as it's confirmed.";
  return sendErrorResponse(reply, 409, ErrorCode.VALIDATION_ERROR, message);
}

/** GET /api/pricing — public, so the request form and landing page show the configured prices. */
async function getPricing(_request: FastifyRequest, reply: FastifyReply) {
  return reply.status(200).send({
    reviewPriceCents: appConfig.reviewPriceCents,
    callPriceCents: appConfig.callPriceCents,
    turnaroundDays: appConfig.reviewTurnaroundDays,
  });
}

/** POST /api/reviews — create (or re-use an unpaid) review for a policy and start checkout. */
async function createReview(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireCustomer(request, reply);
    const user = request.user;
    if (!user) return;

    const parsed = createReviewSchema.safeParse(request.body);
    if (!parsed.success) {
      return sendErrorResponse(
        reply,
        400,
        ErrorCode.VALIDATION_ERROR,
        parsed.error.issues[0]?.message ?? "Invalid request",
        parsed.error.flatten()
      );
    }
    const { policyId, intake, contactPhone, contactConsent } = parsed.data;

    const [policy] = await db
      .select()
      .from(contracts)
      .where(and(eq(contracts.id, policyId), eq(contracts.userId, user.id), eq(contracts.isDeleted, false)))
      .limit(1);
    if (!policy) {
      return sendErrorResponse(reply, 404, ErrorCode.NOT_FOUND, "Policy not found");
    }

    // Re-use an unpaid review (user went back and re-submitted) so we never create duplicates. Locking the policy
    // makes that hold for simultaneous submits too.
    const reviewId = await db.transaction(async (tx) => {
      const [locked] = await tx
        .select({ isDeleted: contracts.isDeleted })
        .from(contracts)
        .where(eq(contracts.id, policyId))
        .for("update");
      if (!locked || locked.isDeleted) return "deleted";
      const [existing] = await tx
        .select()
        .from(humanReviews)
        .where(
          and(
            eq(humanReviews.contractId, policyId),
            eq(humanReviews.userId, user.id),
            ne(humanReviews.status, "cancelled")
          )
        )
        .orderBy(desc(humanReviews.createdAt))
        .limit(1);

      if (existing) {
        if (existing.status !== "pending") return null;
        await tx
          .update(humanReviews)
          .set({ intakeAnswers: intake, contactPhone, contactConsent, updatedAt: new Date() })
          .where(eq(humanReviews.id, existing.id));
        return existing.id;
      }
      const [created] = await tx
        .insert(humanReviews)
        .values({
          userId: user.id,
          contractId: policyId,
          status: "pending",
          intakeAnswers: intake,
          contactPhone,
          contactConsent,
        })
        .returning({ id: humanReviews.id });
      return created.id;
    });
    if (reviewId === "deleted") return sendErrorResponse(reply, 404, ErrorCode.NOT_FOUND, "Policy not found");
    if (!reviewId) {
      return sendErrorResponse(reply, 409, ErrorCode.VALIDATION_ERROR, "This policy already has a review in progress");
    }

    const checkout = await openCheckout("review", {
      reviewId,
      customerEmail: user.email,
      policyName: policy.originalFileName,
    });
    if (checkout.status !== "open") return sendNotPayable(reply, checkout.status);
    return reply.status(201).send({ reviewId, checkoutUrl: checkout.url });
  } catch (error) {
    request.log.error(error, "Error creating review");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to create review");
  }
}

/** GET /api/reviews */
async function listReviews(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireAuth(request, reply);
    const user = request.user;
    if (!user) return;

    const rows = await db
      .select({ review: humanReviews, policy: contracts })
      .from(humanReviews)
      .leftJoin(contracts, eq(humanReviews.contractId, contracts.id))
      .where(eq(humanReviews.userId, user.id))
      .orderBy(desc(humanReviews.createdAt));

    // List view deliberately omits the assessment body.
    const reviews = rows.map(({ review, policy }) => ({ ...toCustomerReview(review, policy), assessment: undefined }));
    return reply.status(200).send({ reviews, total: reviews.length });
  } catch (error) {
    request.log.error(error, "Error listing reviews");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to fetch reviews");
  }
}

/** GET /api/reviews/:id */
async function getReview(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireAuth(request, reply);
    if (!request.user) return;
    const { id } = request.params as { id: string };

    const row = await loadOwnReview(request, reply, id);
    if (!row) return;

    const pdfUrl = await getPolicyDownloadUrl(row.policy);
    return reply.status(200).send({
      ...toCustomerReview(row.review, row.policy),
      intake: row.review.intakeAnswers ?? undefined,
      contactPhone: row.review.contactPhone ?? undefined,
      pdfUrl,
    });
  } catch (error) {
    request.log.error(error, "Error fetching review");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to fetch review");
  }
}

/** POST /api/reviews/:id/checkout — restart payment for an unpaid review. */
async function restartCheckout(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireCustomer(request, reply);
    const user = request.user;
    if (!user) return;
    const { id } = request.params as { id: string };

    const row = await loadOwnReview(request, reply, id);
    if (!row) return;
    if (row.review.status !== "pending") {
      return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, "This review has already been paid for");
    }

    const checkout = await openCheckout("review", {
      reviewId: row.review.id,
      customerEmail: user.email,
      policyName: row.policy?.originalFileName ?? "your policy",
    });
    if (checkout.status !== "open") return sendNotPayable(reply, checkout.status);
    return reply.status(200).send({ checkoutUrl: checkout.url });
  } catch (error) {
    request.log.error(error, "Error restarting checkout");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to start checkout");
  }
}

/** POST /api/reviews/:id/call-checkout — buy the 30-minute call add-on (after delivery). */
async function startCallCheckout(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireCustomer(request, reply);
    const user = request.user;
    if (!user) return;
    const { id } = request.params as { id: string };

    const row = await loadOwnReview(request, reply, id);
    if (!row) return;
    if (row.review.status !== "completed") {
      return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, "A call can be added once your review is delivered");
    }
    if (row.review.callPaidAt) {
      return sendErrorResponse(reply, 400, ErrorCode.VALIDATION_ERROR, "You've already purchased a call for this review");
    }

    const checkout = await openCheckout("call", {
      reviewId: row.review.id,
      customerEmail: user.email,
      policyName: row.policy?.originalFileName ?? "your policy",
    });
    if (checkout.status !== "open") return sendNotPayable(reply, checkout.status);
    return reply.status(200).send({ checkoutUrl: checkout.url });
  } catch (error) {
    request.log.error(error, "Error starting call checkout");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to start checkout");
  }
}

/**
 * POST /api/reviews/:id/sync — pull payment state from Stripe and apply it.
 * Covers the customer landing back on the site before the webhook arrives (and local dev without the webhook).
 */
async function syncReview(request: FastifyRequest, reply: FastifyReply) {
  try {
    await requireAuth(request, reply);
    if (!request.user) return;
    const { id } = request.params as { id: string };

    const row = await loadOwnReview(request, reply, id);
    if (!row) return;

    const { checkoutSessionId, callCheckoutSessionId } = row.review;
    const review = checkoutSessionId ? await syncCheckoutSession(checkoutSessionId) : undefined;
    const call = callCheckoutSessionId ? await syncCheckoutSession(callCheckoutSessionId) : undefined;

    const row2 = await loadOwnReview(request, reply, id);
    if (!row2) return;
    return reply.status(200).send({
      status: row2.review.status,
      callPaid: !!row2.review.callPaidAt,
      // Submitted with a delayed payment method and not settled yet
      reviewProcessing: review?.payment === "processing",
      callProcessing: call?.payment === "processing",
    });
  } catch (error) {
    request.log.error(error, "Error syncing review");
    return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, "Failed to sync payment status");
  }
}

export async function reviewsRoutes(fastify: FastifyInstance) {
  fastify.get("/api/pricing", getPricing);
  fastify.post("/api/reviews", createReview);
  fastify.get("/api/reviews", listReviews);
  fastify.get("/api/reviews/:id", getReview);
  fastify.post("/api/reviews/:id/checkout", restartCheckout);
  fastify.post("/api/reviews/:id/call-checkout", startCallCheckout);
  fastify.post("/api/reviews/:id/sync", syncReview);
}
