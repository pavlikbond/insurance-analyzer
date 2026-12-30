import { createHash } from "node:crypto";
import Stripe from "stripe";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { appConfig } from "../config/index.js";
import { db } from "../db/index.js";
import { calls, humanReviews, payments } from "../db/schema.js";
import { addBusinessDays } from "./business-days.js";
import { getCaseContact, latestReview } from "./cases.js";
import {
  sendReviewReceivedEmail,
  sendNewReviewAdminEmail,
  sendCallPurchasedEmails,
  sendPaymentFailedEmail,
  sendAdminAlertEmail,
} from "./email.js";
import type { Transaction } from "./roles.js";

export const stripe = new Stripe(appConfig.stripe.secretKey);

export type CheckoutKind = "review" | "call";

interface CheckoutParams {
  /** The review or call being paid for. */
  id: string;
  caseId: string;
  customerEmail: string;
  policyName: string;
}

const CURRENCY = "usd";
const priceCents = (kind: CheckoutKind) => (kind === "review" ? appConfig.reviewPriceCents : appConfig.callPriceCents);
const paymentTypeOf = (kind: CheckoutKind) => (kind === "review" ? ("human_review" as const) : ("call_addon" as const));
const formatUsd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const idOf = (ref: string | { id: string } | null | undefined) => (typeof ref === "string" ? ref : (ref?.id ?? null));

// ---- What a payment is for: a review or a call ----

interface Target {
  kind: CheckoutKind;
  id: string;
}

/** Null if the metadata isn't ours. Call checkouts opened before cases existed name the review, whose id the call was given. */
function targetOf(metadata: Stripe.Metadata | null | undefined): Target | null {
  if (metadata?.kind === "review" && metadata.reviewId) return { kind: "review", id: metadata.reviewId };
  const callId = metadata?.callId ?? metadata?.reviewId;
  return metadata?.kind === "call" && callId ? { kind: "call", id: callId } : null;
}

const tableOf = (kind: CheckoutKind) => (kind === "review" ? humanReviews : calls);
const paymentsFor = ({ kind, id }: Target) => eq(kind === "review" ? payments.humanReviewId : payments.callId, id);
const targetOfPayment = (payment: typeof payments.$inferSelect): Target | null =>
  payment.humanReviewId
    ? { kind: "review", id: payment.humanReviewId }
    : payment.callId
      ? { kind: "call", id: payment.callId }
      : null;

async function findTarget({ kind, id }: Target) {
  const table = tableOf(kind);
  const [row] = await db
    .select({ caseId: table.caseId, checkoutSessionId: table.checkoutSessionId, status: table.status })
    .from(table)
    .where(eq(table.id, id))
    .limit(1);
  return row;
}

/** Lock what is being paid for, so concurrent payments and refunds for it are applied one after another. */
async function lockTarget(tx: Transaction, { kind, id }: Target) {
  const table = tableOf(kind);
  const [row] = await tx.select({ caseId: table.caseId, status: table.status }).from(table).where(eq(table.id, id)).for("update");
  return row;
}

/** The staff page to link to in an alert about a payment. */
async function staffReviewId(target: Target | null, caseId: string | null): Promise<string | undefined> {
  if (target?.kind === "review") return target.id;
  return caseId ? (await latestReview(caseId))?.id : undefined;
}

// ---- Starting a checkout ----

/**
 * `previousSessionId` is part of the idempotency key: concurrent clicks and retries that start from the same state
 * get the same session back from Stripe, while a genuinely new attempt (after the old one expired) gets a new one.
 */
function createSession(kind: CheckoutKind, params: CheckoutParams, previousSessionId: string | null) {
  const isReview = kind === "review";
  const amount = priceCents(kind);
  const metadata = { caseId: params.caseId, [isReview ? "reviewId" : "callId"]: params.id, kind, amountCents: String(amount) };
  const body: Stripe.Checkout.SessionCreateParams = {
    mode: "payment",
    customer_email: params.customerEmail,
    client_reference_id: params.id,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: CURRENCY,
          unit_amount: amount,
          product_data: {
            name: isReview ? "Professional insurance policy review" : "30-minute policy review call",
            description: isReview
              ? `Written review of ${params.policyName} by an experienced insurance professional`
              : `One-on-one call to go over the review of ${params.policyName}`,
          },
        },
      },
    ],
    metadata,
    payment_intent_data: { metadata },
    success_url: `${appConfig.frontendOrigin}/cases/${params.caseId}?checkout=success&kind=${kind}`,
    cancel_url: `${appConfig.frontendOrigin}/cases/${params.caseId}?checkout=cancelled`,
  };
  // Stripe rejects a reused key with different parameters, so the parameters are part of the key.
  const hash = createHash("sha256")
    .update(JSON.stringify([previousSessionId, body]))
    .digest("hex");
  return stripe.checkout.sessions.create(body, { idempotencyKey: `checkout-${kind}-${params.id}-${hash}` });
}

/** Fetch a session with its payment intent. Null if it doesn't exist (e.g. the Stripe account or mode was switched). */
async function retrieveSession(sessionId: string): Promise<Stripe.Checkout.Session | null> {
  try {
    return await stripe.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent"] });
  } catch (error) {
    if (error instanceof Stripe.errors.StripeInvalidRequestError && error.code === "resource_missing") return null;
    throw error;
  }
}

export type SessionPaymentState = "paid" | "processing" | "unpaid";

/** Needs a session with `payment_intent` expanded. "processing" = submitted with a delayed method, not settled yet. */
function sessionPaymentState(session: Stripe.Checkout.Session): SessionPaymentState {
  if (session.payment_status === "paid") return "paid";
  if (session.status !== "complete") return "unpaid";
  const intent = session.payment_intent;
  const failed =
    !!intent && typeof intent !== "string" && ["requires_payment_method", "canceled"].includes(intent.status);
  return failed ? "unpaid" : "processing";
}

export type OpenCheckoutResult = { status: "open"; url: string } | { status: "paid" } | { status: "processing" };

/**
 * Get a payable checkout for a review or call, making sure at most one is payable at a time: an open session is re-used, or
 * expired first if the price changed. Reports "paid"/"processing" instead of letting the customer pay again.
 */
export async function openCheckout(kind: CheckoutKind, params: CheckoutParams): Promise<OpenCheckoutResult> {
  const target = await findTarget({ kind, id: params.id });
  if (!target) throw new Error(`The ${kind} ${params.id} was not found`);
  const previousId = target.checkoutSessionId;

  let previous = previousId ? await retrieveSession(previousId) : null;
  if (previous?.status === "open") {
    if (previous.url && previous.metadata?.amountCents === String(priceCents(kind))) {
      return { status: "open", url: previous.url };
    }
    const openId = previous.id;
    try {
      await stripe.checkout.sessions.expire(openId);
      previous = null;
    } catch (error) {
      // The customer may have paid, or it may have expired, since we looked. Anything still open is a real failure.
      previous = await retrieveSession(openId);
      if (previous?.status === "open") throw error;
    }
  }

  if (previous) {
    const state = sessionPaymentState(previous);
    if (state === "processing") return { status: "processing" };
    if (state === "paid") {
      await fulfillCheckoutSession(previous);
      // A refunded payment is the one case where paying again is right (re-buying a refunded call).
      const [payment] = await db
        .select({ status: payments.status })
        .from(payments)
        .where(eq(payments.stripePaymentIntentId, idOf(previous.payment_intent) ?? previous.id))
        .limit(1);
      if (payment?.status !== "refunded") return { status: "paid" };
    }
  }

  const session = await createSession(kind, params, previousId);
  if (!session.url) throw new Error(`Checkout session ${session.id} has no URL`);
  const table = tableOf(kind);
  await db.update(table).set({ checkoutSessionId: session.id }).where(eq(table.id, params.id));
  return { status: "open", url: session.url };
}

// ---- Applying payments ----

export interface FulfillResult {
  fulfilled: boolean;
  reason?: string;
}

/** What was charged in our own currency. With Adaptive Pricing the session total can be in the customer's currency. */
function chargedAmount(session: Stripe.Checkout.Session) {
  const conversion = session.currency_conversion;
  return conversion
    ? { amount: conversion.amount_total, currency: conversion.source_currency }
    : { amount: session.amount_total ?? 0, currency: session.currency ?? CURRENCY };
}

/**
 * Apply a paid Checkout Session to our database.
 *
 * This is the ONLY place that turns a payment into app state. It is called from the webhook and from the
 * post-checkout sync endpoint, and it is idempotent: the payments row is unique on the payment intent id,
 * so a second call for the same payment does nothing (no duplicate emails, no due-date reset).
 *
 * Every payment we receive is recorded. One that doesn't buy anything (a duplicate, a cancelled review, a wrong
 * amount) changes nothing else and alerts the admin so it can be refunded.
 */
export async function fulfillCheckoutSession(session: Stripe.Checkout.Session): Promise<FulfillResult> {
  if (session.payment_status !== "paid") {
    return { fulfilled: false, reason: `payment_status is ${session.payment_status}` };
  }

  const target = targetOf(session.metadata);
  if (!target) return { fulfilled: false, reason: "session has no review or call in its metadata" };
  const { kind, id } = target;
  const what = kind === "review" ? "review" : "call add-on";

  const paymentIntentId = idOf(session.payment_intent) ?? session.id;
  const charged = chargedAmount(session);

  const found = await findTarget(target);
  const contact = found && (await getCaseContact(found.caseId));
  if (!contact) {
    // It is created before its checkout, so it has been deleted since: retrying can't help, a person must look.
    await sendAdminAlertEmail(
      `Payment for a ${what} that no longer exists`,
      `A payment of ${formatUsd(charged.amount)} (${paymentIntentId}) was received for ${what} ${id}, which does not exist. Refund it in the Stripe dashboard.`
    );
    return { fulfilled: false, reason: `${what} ${id} not found` };
  }

  const now = new Date();
  const dueAt = addBusinessDays(now, appConfig.reviewTurnaroundDays);

  const outcome = await db.transaction(async (tx) => {
    const locked = await lockTarget(tx, target);
    if (!locked) throw new Error(`The ${what} ${id} was deleted while its payment was being applied`);

    const inserted = await tx
      .insert(payments)
      .values({
        userId: contact.userId,
        caseId: contact.caseId,
        stripePaymentIntentId: paymentIntentId,
        amount: charged.amount,
        currency: charged.currency,
        status: "succeeded",
        type: paymentTypeOf(kind),
        ...(kind === "review" ? { humanReviewId: id } : { callId: id }),
      })
      .onConflictDoNothing({ target: payments.stripePaymentIntentId })
      .returning({ id: payments.id });
    if (inserted.length === 0) return { applied: false as const, reason: "already fulfilled" };

    // Sessions created before amountCents was added to the metadata have nothing to compare against.
    const expected = session.metadata?.amountCents;
    if (expected && (charged.currency !== CURRENCY || String(charged.amount) !== expected)) {
      return { applied: false as const, reason: "amount mismatch", problem: "it does not match the price that was charged" };
    }
    if (locked.status === "cancelled" || locked.status === "refunded") {
      return { applied: false as const, reason: `${what} is ${locked.status}`, problem: `the ${what} is ${locked.status}` };
    }
    if (locked.status !== "pending") {
      return { applied: false as const, reason: "duplicate payment", problem: "it was already paid for" };
    }

    if (kind === "review") {
      await tx.update(humanReviews).set({ status: "queued", paidAt: now, dueAt, updatedAt: now }).where(eq(humanReviews.id, id));
    } else {
      await tx.update(calls).set({ status: "paid", paidAt: now, updatedAt: now }).where(eq(calls.id, id));
    }
    return { applied: true as const };
  });

  if (!outcome.applied) {
    if (outcome.problem) {
      await sendAdminAlertEmail(
        "Payment needs a refund",
        `A ${what} payment of ${formatUsd(charged.amount)} from ${contact.customerEmail} was received, but ${outcome.problem}. Check payment ${paymentIntentId} in the Stripe dashboard and refund it there.`,
        await staffReviewId(target, contact.caseId)
      );
    }
    return { fulfilled: false, reason: outcome.reason };
  }

  const emailCtx = { ...contact, reviewId: await staffReviewId(target, contact.caseId) };

  // Emails are best-effort and never throw.
  if (kind === "review") {
    await sendReviewReceivedEmail({ ...emailCtx, dueAt });
    await sendNewReviewAdminEmail({ ...emailCtx, dueAt, phone: contact.contactPhone });
  } else {
    await sendCallPurchasedEmails({ ...emailCtx, bookingUrl: appConfig.callBookingUrl || undefined });
  }

  return { fulfilled: true };
}

/** Fetch the current session from Stripe and apply it. Used for webhooks (events can be stale) and the sync endpoint. */
export async function syncCheckoutSession(sessionId: string): Promise<FulfillResult & { payment: SessionPaymentState }> {
  const session = await retrieveSession(sessionId);
  if (!session) return { fulfilled: false, reason: "session not found", payment: "unpaid" };
  return { ...(await fulfillCheckoutSession(session)), payment: sessionPaymentState(session) };
}

/** A delayed payment (e.g. a bank debit) failed after checkout. Nothing to undo; ask the customer to pay again. */
export async function handleAsyncPaymentFailed(sessionId: string): Promise<{ notified: boolean }> {
  const session = await retrieveSession(sessionId);
  const target = targetOf(session?.metadata);
  if (!session || !target || sessionPaymentState(session) === "paid") return { notified: false };

  // Stay quiet if the customer has already paid or started another checkout.
  const found = await findTarget(target);
  if (found?.status !== "pending" || found.checkoutSessionId !== session.id) return { notified: false };
  const contact = await getCaseContact(found.caseId);
  if (!contact) return { notified: false };

  await sendPaymentFailedEmail(contact);
  return { notified: true };
}

// ---- Refunds and disputes ----

/**
 * Record that a payment was refunded (fully). Idempotent: a payment that is already "refunded" is left alone and no
 * second alert is sent.
 *
 * A refunded review fee cancels the review unless it was already delivered; a refunded call can be bought again.
 * Neither happens while another payment still covers it, i.e. when the refund was for a duplicate.
 */
async function recordRefund(paymentIntentId: string): Promise<{ applied: boolean; reason?: string }> {
  const now = new Date();
  const result = await db.transaction(async (tx) => {
    const [found] = await tx.select().from(payments).where(eq(payments.stripePaymentIntentId, paymentIntentId)).limit(1);
    if (!found) return { applied: false as const, reason: "no matching payment" };
    // Same lock order as fulfillCheckoutSession: what was paid for first, then its payments.
    const target = targetOfPayment(found);
    if (target) await lockTarget(tx, target);
    const [payment] = await tx
      .update(payments)
      .set({ status: "refunded", updatedAt: now })
      .where(and(eq(payments.id, found.id), ne(payments.status, "refunded")))
      .returning();
    if (!payment) return { applied: false as const, reason: "already refunded" };

    if (target) {
      const [other] = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(and(paymentsFor(target), eq(payments.status, "succeeded")))
        .limit(1);
      if (!other && target.kind === "review") {
        await tx
          .update(humanReviews)
          .set({ status: "cancelled", updatedAt: now })
          .where(and(eq(humanReviews.id, target.id), inArray(humanReviews.status, ["pending", "queued", "in_progress"])));
      } else if (!other) {
        await tx.update(calls).set({ status: "refunded", updatedAt: now }).where(eq(calls.id, target.id));
      }
    }
    return { applied: true as const, payment };
  });

  if (!result.applied) return result;
  await sendAdminAlertEmail(
    "Payment refunded",
    `A ${result.payment.type === "call_addon" ? "call add-on" : "review"} payment of ${formatUsd(result.payment.amount)} was refunded.`,
    await staffReviewId(targetOfPayment(result.payment), result.payment.caseId)
  );
  return { applied: true };
}

export type RefundState = "refunded" | "pending" | "partial" | "none";

/**
 * Bring our payment in line with its refunds in Stripe. Always reads the current refunds rather than trusting an event,
 * so late, duplicate or out-of-order events are harmless. Only refunds that succeeded count.
 */
export async function syncRefunds(paymentIntentId: string): Promise<{ state: RefundState; reason?: string }> {
  const [intent, refunds] = await Promise.all([
    stripe.paymentIntents.retrieve(paymentIntentId),
    stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100 }),
  ]);
  const refunded = refunds.data.filter((r) => r.status === "succeeded").reduce((sum, r) => sum + r.amount, 0);
  const isPending = refunds.data.some((r) => r.status === "pending" || r.status === "requires_action");
  const isFull = refunded > 0 && refunded >= intent.amount_received;
  const state: RefundState = isFull ? "refunded" : isPending ? "pending" : refunded > 0 ? "partial" : "none";

  const [payment] = await db.select().from(payments).where(eq(payments.stripePaymentIntentId, paymentIntentId)).limit(1);
  if (!payment) {
    const target = targetOf(intent.metadata);
    // Ours, but the payment hasn't been recorded yet. Failing makes Stripe redeliver the refund later.
    if (target && (await findTarget(target))) throw new Error(`Refund for ${paymentIntentId} arrived before its payment was recorded`);
    return { state, reason: "no matching payment" };
  }

  if (isFull) {
    const result = await recordRefund(paymentIntentId);
    return { state, reason: result.reason };
  }
  if (payment.status === "refunded") {
    // The bank returned a refund that had looked successful: we still hold the money.
    await db.update(payments).set({ status: "succeeded", updatedAt: new Date() }).where(eq(payments.id, payment.id));
  }
  return { state };
}

/** A refund failed, so the customer hasn't got their money back. */
export async function handleRefundFailed(refund: Stripe.Refund): Promise<void> {
  const paymentIntentId = idOf(refund.payment_intent);
  if (!paymentIntentId) return;
  const { reason } = await syncRefunds(paymentIntentId);
  if (reason === "no matching payment") return;
  const [payment] = await db.select().from(payments).where(eq(payments.stripePaymentIntentId, paymentIntentId)).limit(1);
  await sendAdminAlertEmail(
    "Refund failed",
    `A refund of ${formatUsd(refund.amount)} for payment ${paymentIntentId} failed (${refund.failure_reason ?? "no reason given"}). The customer has not been refunded. Open the payment in the Stripe dashboard to sort it out.`,
    payment && (await staffReviewId(targetOfPayment(payment), payment.caseId))
  );
}

/** A customer opened a dispute (chargeback). We only alert: responding to disputes happens in the Stripe dashboard. */
export async function alertDispute(dispute: Stripe.Dispute): Promise<void> {
  const paymentIntentId = idOf(dispute.payment_intent);
  const [payment] = paymentIntentId
    ? await db.select().from(payments).where(eq(payments.stripePaymentIntentId, paymentIntentId)).limit(1)
    : [];
  await sendAdminAlertEmail(
    "Stripe dispute opened",
    `A dispute (${dispute.reason}) was opened for ${formatUsd(dispute.amount)}. Respond in the Stripe dashboard before the deadline.`,
    payment && (await staffReviewId(targetOfPayment(payment), payment.caseId))
  );
}

/** Refund the fee of a review, or the call of its case, through Stripe, then reflect the refund's actual state locally. */
export async function refundReviewPayment(
  reviewId: string,
  kind: CheckoutKind
): Promise<{ ok: true; state: "refunded" | "pending" } | { ok: false; code: "not_found" | "failed"; reason: string }> {
  const review = await findTarget({ kind: "review", id: reviewId });
  if (!review) return { ok: false, code: "not_found", reason: "Review not found" };
  // A call belongs to the case rather than to one of its reviews
  const [payment] = await db
    .select()
    .from(payments)
    .where(
      and(
        kind === "review" ? eq(payments.humanReviewId, reviewId) : eq(payments.caseId, review.caseId),
        eq(payments.type, paymentTypeOf(kind)),
        eq(payments.status, "succeeded")
      )
    )
    .orderBy(desc(payments.createdAt))
    .limit(1);
  if (!payment) return { ok: false, code: "not_found", reason: "No refundable payment found" };

  const paymentIntentId = payment.stripePaymentIntentId;
  let { state } = await syncRefunds(paymentIntentId); // it may already have been refunded in the dashboard
  if (state === "none" || state === "partial") {
    // Counting earlier refunds in the key means a double click can't refund twice, but a failed refund can be retried.
    const earlier = await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100 });
    await stripe.refunds.create(
      { payment_intent: paymentIntentId },
      { idempotencyKey: `refund-${payment.id}-${earlier.data.length}` }
    );
    ({ state } = await syncRefunds(paymentIntentId));
  }
  return state === "refunded" || state === "pending"
    ? { ok: true, state }
    : { ok: false, code: "failed", reason: "Stripe could not complete the refund. Check the payment in the Stripe dashboard." };
}
