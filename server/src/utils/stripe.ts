import Stripe from "stripe";
import { eq } from "drizzle-orm";
import { appConfig } from "../config/index.js";
import { db } from "../db/index.js";
import { humanReviews, contracts, payments } from "../db/schema.js";
import { user } from "../db/auth-schema.js";
import {
  sendReviewReceivedEmail,
  sendNewReviewAdminEmail,
  sendCallPurchasedEmails,
} from "./email.js";

export const stripe = new Stripe(appConfig.stripe.secretKey);

export type CheckoutKind = "review" | "call";

interface CheckoutParams {
  reviewId: string;
  customerEmail: string;
  policyName: string;
}

function buildSession(kind: CheckoutKind, params: CheckoutParams) {
  const isReview = kind === "review";
  return stripe.checkout.sessions.create({
    mode: "payment",
    customer_email: params.customerEmail,
    client_reference_id: params.reviewId,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: isReview ? appConfig.reviewPriceCents : appConfig.callPriceCents,
          product_data: {
            name: isReview ? "Professional insurance policy review" : "30-minute policy review call",
            description: isReview
              ? `Written review of ${params.policyName} by an experienced insurance professional`
              : `One-on-one call to go over the review of ${params.policyName}`,
          },
        },
      },
    ],
    metadata: { reviewId: params.reviewId, kind },
    payment_intent_data: { metadata: { reviewId: params.reviewId, kind } },
    success_url: `${appConfig.frontendOrigin}/reviews/${params.reviewId}?checkout=success&kind=${kind}`,
    cancel_url: `${appConfig.frontendOrigin}/reviews/${params.reviewId}?checkout=cancelled`,
  });
}

export const createReviewCheckoutSession = (params: CheckoutParams) => buildSession("review", params);
export const createCallCheckoutSession = (params: CheckoutParams) => buildSession("call", params);

export interface FulfillResult {
  fulfilled: boolean;
  reason?: string;
}

/**
 * Apply a paid Checkout Session to our database.
 *
 * This is the ONLY place that turns a payment into app state. It is called from the webhook and from the
 * post-checkout sync endpoint, and it is idempotent: the payments row is unique on the payment intent id,
 * so a second call for the same payment does nothing (no duplicate emails, no due-date reset).
 */
export async function fulfillCheckoutSession(session: Stripe.Checkout.Session): Promise<FulfillResult> {
  if (session.payment_status !== "paid") {
    return { fulfilled: false, reason: `payment_status is ${session.payment_status}` };
  }

  const reviewId = session.metadata?.reviewId;
  const kind = session.metadata?.kind as CheckoutKind | undefined;
  if (!reviewId || (kind !== "review" && kind !== "call")) {
    return { fulfilled: false, reason: "session has no reviewId/kind metadata" };
  }

  const paymentIntentId =
    typeof session.payment_intent === "string" ? session.payment_intent : (session.payment_intent?.id ?? session.id);

  const [row] = await db
    .select({
      review: humanReviews,
      policyName: contracts.originalFileName,
      customerName: user.name,
      customerEmail: user.email,
    })
    .from(humanReviews)
    .innerJoin(user, eq(humanReviews.userId, user.id))
    .leftJoin(contracts, eq(humanReviews.contractId, contracts.id))
    .where(eq(humanReviews.id, reviewId))
    .limit(1);

  if (!row) {
    return { fulfilled: false, reason: `review ${reviewId} not found` };
  }
  const { review } = row;

  // Note: a user may retry payment, creating a newer session; any paid session for this review is honoured, once
  // (idempotency is enforced by the unique payment intent id below).
  const now = new Date();
  const dueAt = new Date(now.getTime() + appConfig.reviewTurnaroundDays * 24 * 60 * 60 * 1000);

  const didApply = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(payments)
      .values({
        userId: review.userId,
        stripePaymentIntentId: paymentIntentId,
        amount: session.amount_total ?? (kind === "review" ? appConfig.reviewPriceCents : appConfig.callPriceCents),
        currency: session.currency ?? "usd",
        status: "succeeded",
        type: kind === "review" ? "human_review" : "call_addon",
        humanReviewId: review.id,
      })
      .onConflictDoNothing({ target: payments.stripePaymentIntentId })
      .returning({ id: payments.id });

    if (inserted.length === 0) {
      return false; // already fulfilled
    }

    if (kind === "review") {
      // Only move forward from "pending"; never resurrect or reset an in-flight review.
      if (review.status === "pending") {
        await tx
          .update(humanReviews)
          .set({ status: "queued", paidAt: now, dueAt, updatedAt: now })
          .where(eq(humanReviews.id, review.id));
      }
    } else {
      await tx
        .update(humanReviews)
        .set({ callPaidAt: now, updatedAt: now })
        .where(eq(humanReviews.id, review.id));
    }
    return true;
  });

  if (!didApply) {
    return { fulfilled: false, reason: "already fulfilled" };
  }

  const emailCtx = {
    reviewId: review.id,
    policyName: row.policyName ?? "your policy",
    customerName: row.customerName,
    customerEmail: row.customerEmail,
  };

  // Emails are best-effort and never throw.
  if (kind === "review") {
    await sendReviewReceivedEmail({ ...emailCtx, dueAt });
    await sendNewReviewAdminEmail({ ...emailCtx, dueAt, phone: review.contactPhone });
  } else {
    await sendCallPurchasedEmails({ ...emailCtx, bookingUrl: appConfig.callBookingUrl || undefined });
  }

  return { fulfilled: true };
}
