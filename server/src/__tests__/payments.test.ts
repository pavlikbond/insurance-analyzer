import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { eq } from "drizzle-orm";
import Stripe from "stripe";

vi.mock("../db/index.js", () => import("./test-db.js"));
vi.mock("../utils/email.js", () => ({
  sendReviewReceivedEmail: vi.fn(),
  sendNewReviewAdminEmail: vi.fn(),
  sendCallPurchasedEmails: vi.fn(),
  sendPaymentFailedEmail: vi.fn(),
  sendAdminAlertEmail: vi.fn(),
  sendReviewDeliveredEmail: vi.fn(),
}));
vi.mock("../middleware/auth.js", () => {
  const signIn = async (request: FastifyRequest) => {
    request.user = { id: "u1", email: "customer@example.com", sessionId: "s1", role: "admin" };
  };
  return { requireAuth: signIn, requireCustomer: signIn, requireReviewer: signIn, requireAdmin: signIn };
});
vi.mock("../utils/ai-analysis.js", () => ({ runPolicyAnalysis: vi.fn() }));

import { db } from "../db/index.js";
import { calls, cases, documents, humanReviews, payments } from "../db/schema.js";
import { user } from "../db/auth-schema.js";
import { appConfig } from "../config/index.js";
import * as email from "../utils/email.js";
import { stripe } from "../utils/stripe.js";
import { casesRoutes } from "../routes/cases.js";
import { adminReviewsRoutes } from "../routes/admin-reviews.js";
import { stripeWebhookRoutes } from "../routes/stripe-webhook.js";

// ---- A minimal in-memory Stripe behind the real client ----

/* eslint-disable @typescript-eslint/no-explicit-any */
let sessions: Map<string, any>;
let refunds: any[];
let refundStatus: string;
let idempotent: Map<string, { body: string; result: any }>;
let counter = 0;

function once(key: string, body: unknown, make: () => any) {
  const hit = idempotent.get(key);
  if (hit) {
    if (hit.body !== JSON.stringify(body)) throw new Error("idempotency key reused with different parameters");
    return hit.result;
  }
  const result = make();
  idempotent.set(key, { body: JSON.stringify(body), result: structuredClone(result) });
  return result;
}

function installFakeStripe() {
  sessions = new Map();
  refunds = [];
  refundStatus = "succeeded";
  idempotent = new Map();
  const notFound = () =>
    new Stripe.errors.StripeInvalidRequestError({ type: "invalid_request_error", code: "resource_missing", message: "No such session" } as any);

  vi.spyOn(stripe.checkout.sessions, "create").mockImplementation((async (body: any, opts: any) =>
    once(opts.idempotencyKey, body, () => {
      const id = `cs_${++counter}`;
      const session = {
        id,
        url: `https://checkout.test/${id}`,
        status: "open",
        payment_status: "unpaid",
        payment_intent: null,
        amount_total: body.line_items[0].price_data.unit_amount,
        currency: "usd",
        currency_conversion: null,
        metadata: body.metadata,
      };
      sessions.set(id, session);
      return session;
    })) as any);
  vi.spyOn(stripe.checkout.sessions, "retrieve").mockImplementation((async (id: string) => {
    const session = sessions.get(id);
    if (!session) throw notFound();
    return structuredClone(session);
  }) as any);
  vi.spyOn(stripe.checkout.sessions, "expire").mockImplementation((async (id: string) => {
    const session = sessions.get(id);
    if (session.status !== "open") throw new Error("only open sessions can be expired");
    session.status = "expired";
    return session;
  }) as any);
  vi.spyOn(stripe.paymentIntents, "retrieve").mockImplementation((async (id: string) => {
    const session = [...sessions.values()].find((s) => s.payment_intent?.id === id);
    return { id, metadata: session?.metadata ?? {}, amount_received: session?.amount_total ?? 0 };
  }) as any);
  vi.spyOn(stripe.refunds, "list").mockImplementation((async (q: any) => ({
    data: refunds.filter((r) => r.payment_intent === q.payment_intent),
  })) as any);
  vi.spyOn(stripe.refunds, "create").mockImplementation((async (body: any, opts: any) =>
    once(opts.idempotencyKey, body, () => addRefund(body.payment_intent, refundStatus))) as any);
}

function addRefund(paymentIntentId: string, status: string, amount?: number) {
  const total = [...sessions.values()].find((s) => s.payment_intent?.id === paymentIntentId)?.amount_total ?? 0;
  const refund = { id: `re_${++counter}`, object: "refund", payment_intent: paymentIntentId, status, amount: amount ?? total };
  refunds.push(refund);
  return refund;
}

/** The customer completes checkout. Returns the payment intent id. */
function pay(sessionId: string, intentStatus = "succeeded"): string {
  const session = sessions.get(sessionId);
  if (session.status !== "open") throw new Error(`cannot pay a session that is ${session.status}`);
  session.status = "complete";
  session.payment_status = intentStatus === "succeeded" ? "paid" : "unpaid";
  session.payment_intent = { id: `pi_${sessionId}`, status: intentStatus };
  return session.payment_intent.id;
}

/** A payable session that our app no longer points at, like those the old code left behind. */
function strayCheckout(like: string) {
  const id = `cs_${++counter}`;
  sessions.set(id, { ...structuredClone(sessions.get(like)), id, status: "open", payment_status: "unpaid", payment_intent: null });
  return id;
}

// ---- Helpers ----

let app: FastifyInstance;
let caseId: string;

const lastSession = () => [...sessions.keys()].at(-1)!;
const post = (url: string, payload?: object) => app.inject({ method: "POST", url, ...(payload && { payload }) });
const getReview = async (id: string) => (await db.select().from(humanReviews).where(eq(humanReviews.id, id)))[0];
const allPayments = () => db.select().from(payments);

function webhook(type: string, object: object, secret = "whsec_dummy") {
  const payload = JSON.stringify({ id: `evt_${++counter}`, object: "event", type, data: { object } });
  const header = Stripe.webhooks.generateTestHeaderString({ payload, secret });
  return app.inject({
    method: "POST",
    url: "/api/stripe/webhook",
    headers: { "stripe-signature": header, "content-type": "application/json" },
    payload,
  });
}
const completed = (sessionId: string) => webhook("checkout.session.completed", { id: sessionId });

const submitReview = () => post(`/api/cases/${caseId}/checkout`);
const allCalls = () => db.select().from(calls).orderBy(calls.createdAt);

async function startReview() {
  const res = await submitReview();
  expect(res.statusCode).toBe(200);
  const [{ id: reviewId }] = await db.select().from(humanReviews);
  return { reviewId, sessionId: lastSession() };
}

async function paidReview() {
  const started = await startReview();
  const paymentIntentId = pay(started.sessionId);
  expect((await completed(started.sessionId)).statusCode).toBe(200);
  return { ...started, paymentIntentId };
}

async function deliveredReview() {
  const review = await paidReview();
  await db.update(humanReviews).set({ status: "completed" }).where(eq(humanReviews.id, review.reviewId));
  return review;
}

beforeAll(async () => {
  app = Fastify();
  await app.register(casesRoutes);
  await app.register(adminReviewsRoutes);
  await app.register(stripeWebhookRoutes);
});

beforeEach(async () => {
  vi.clearAllMocks();
  installFakeStripe();
  await db.delete(payments);
  await db.delete(user);
  await db.insert(user).values({ id: "u1", name: "Customer", email: "customer@example.com" });
  [{ id: caseId }] = await db
    .insert(cases)
    .values({ userId: "u1", intakeAnswers: { policyType: "auto", state: "TX" }, contactPhone: "555-123-4567", contactConsent: true })
    .returning({ id: cases.id });
  await db.insert(documents).values({ caseId, fileName: "p.pdf", originalFileName: "p.pdf", s3Key: "k", s3Bucket: "b", fileSize: 1 });
});

afterEach(() => {
  appConfig.reviewPriceCents = 25000;
});

describe("starting a checkout", () => {
  it("re-uses the open checkout instead of creating a second payable one", async () => {
    const { sessionId } = await startReview();
    const again = await submitReview();
    expect(again.json().checkoutUrl).toBe(`https://checkout.test/${sessionId}`);
    expect(await db.select().from(humanReviews)).toHaveLength(1);
    expect(sessions.size).toBe(1);
  });

  it("gives simultaneous submits the same review and checkout", async () => {
    const [a, b] = await Promise.all([submitReview(), submitReview()]);
    expect(a.json()).toEqual(b.json());
    expect(sessions.size).toBe(1);
    expect(await db.select().from(humanReviews)).toHaveLength(1);
  });

  it("closes the old checkout when the price changed", async () => {
    const { reviewId, sessionId } = await startReview();
    appConfig.reviewPriceCents = 30000;
    expect((await submitReview()).statusCode).toBe(200);
    expect(sessions.get(sessionId).status).toBe("expired");
    expect(sessions.get(lastSession()).amount_total).toBe(30000);
  });

  it("applies the payment when it completes while the old checkout is being closed", async () => {
    const { reviewId, sessionId } = await startReview();
    appConfig.reviewPriceCents = 30000;
    vi.mocked(stripe.checkout.sessions.expire).mockImplementationOnce((async () => {
      pay(sessionId);
      throw new Error("only open sessions can be expired");
    }) as any);
    expect((await submitReview()).statusCode).toBe(409);
    expect((await getReview(reviewId)).status).toBe("queued");
    expect(sessions.size).toBe(1);
  });

  it("starts a new checkout after the old one expired or no longer exists", async () => {
    const { reviewId, sessionId } = await startReview();
    sessions.get(sessionId).status = "expired";
    expect((await submitReview()).statusCode).toBe(200);
    expect(sessions.size).toBe(2);
    sessions.delete(lastSession());
    expect((await submitReview()).statusCode).toBe(200);
    expect(sessions.size).toBe(2);
  });

  it("applies a payment whose webhook hasn't arrived instead of charging again", async () => {
    const { reviewId, sessionId } = await startReview();
    pay(sessionId);
    expect((await submitReview()).statusCode).toBe(409);
    expect((await getReview(reviewId)).status).toBe("queued");
    expect(sessions.size).toBe(1);
  });

  it("refuses while a delayed payment is processing, and allows a retry once it failed", async () => {
    const { reviewId, sessionId } = await startReview();
    pay(sessionId, "processing");
    expect((await submitReview()).statusCode).toBe(409);
    sessions.get(sessionId).payment_intent.status = "requires_payment_method";
    expect((await submitReview()).statusCode).toBe(200);
    expect(sessions.size).toBe(2);
  });

  it("sells a call again after the first one was refunded, and keeps a record of both", async () => {
    const { reviewId } = await deliveredReview();
    const buy = () => post(`/api/cases/${caseId}/call-checkout`);
    const statuses = async () => (await allCalls()).map((c) => c.status);
    expect((await buy()).statusCode).toBe(200);
    expect((await buy()).statusCode).toBe(200); // the same unpaid call
    pay(lastSession());
    await completed(lastSession());
    expect(await statuses()).toEqual(["paid"]);
    expect((await buy()).statusCode).toBe(400);
    expect((await post(`/api/admin/reviews/${reviewId}/refund`, { kind: "call" })).json()).toEqual({ refunded: true });
    expect(await statuses()).toEqual(["refunded"]);
    expect((await buy()).statusCode).toBe(200);
    expect(sessions.get(lastSession()).status).toBe("open");
    pay(lastSession());
    await completed(lastSession());
    expect(await statuses()).toEqual(["refunded", "paid"]);
    expect((await getReview(reviewId)).status).toBe("completed");
  });

  it("needs a document and the customer's answers", async () => {
    await db.update(documents).set({ isDeleted: true });
    expect((await submitReview()).statusCode).toBe(400);
    await db.update(documents).set({ isDeleted: false });
    await db.update(cases).set({ intakeAnswers: null });
    expect((await submitReview()).statusCode).toBe(400);
    expect(await db.select().from(humanReviews)).toEqual([]);
  });

  it("starts a new review after a cancelled one, but not after a delivered one", async () => {
    const { reviewId } = await deliveredReview();
    expect((await submitReview()).statusCode).toBe(409);
    await db.update(humanReviews).set({ status: "cancelled" }).where(eq(humanReviews.id, reviewId));
    expect((await submitReview()).statusCode).toBe(200);
    expect(await db.select().from(humanReviews)).toHaveLength(2);
  });
});

describe("checkouts opened before cases existed", () => {
  // Their metadata has only a reviewId. The migration gave each call the id of its review.
  const forget = (sessionId: string, kind: string, reviewId: string) => {
    sessions.get(sessionId).metadata = { reviewId, kind, amountCents: String(sessions.get(sessionId).amount_total) };
  };

  it("still pays for the review", async () => {
    const { reviewId, sessionId } = await startReview();
    forget(sessionId, "review", reviewId);
    pay(sessionId);
    await completed(sessionId);
    expect((await getReview(reviewId)).status).toBe("queued");
  });

  it("still pays for the call", async () => {
    const { reviewId } = await deliveredReview();
    await db.insert(calls).values({ id: reviewId, caseId });
    await post(`/api/cases/${caseId}/call-checkout`);
    forget(lastSession(), "call", reviewId);
    pay(lastSession());
    await completed(lastSession());
    expect(await allCalls()).toMatchObject([{ id: reviewId, status: "paid" }]);
    expect((await allPayments()).at(-1)).toMatchObject({ caseId, callId: reviewId, humanReviewId: null });
  });
});

describe("receiving a payment", () => {
  it("rejects events with a bad signature", async () => {
    const { reviewId, sessionId } = await startReview();
    pay(sessionId);
    expect((await webhook("checkout.session.completed", { id: sessionId }, "whsec_wrong")).statusCode).toBe(400);
    expect((await getReview(reviewId)).status).toBe("pending");
  });

  it("applies a payment once, however often the event is delivered", async () => {
    const { reviewId, sessionId } = await paidReview();
    const { dueAt } = await getReview(reviewId);
    await Promise.all([completed(sessionId), post(`/api/cases/${caseId}/sync`)]);
    expect(await getReview(reviewId)).toMatchObject({ status: "queued", dueAt });
    expect(await allPayments()).toHaveLength(1);
    expect(email.sendReviewReceivedEmail).toHaveBeenCalledTimes(1);
    expect(email.sendAdminAlertEmail).not.toHaveBeenCalled();
  });

  it("records a duplicate payment and alerts the admin, and refunding it keeps the review", async () => {
    const { reviewId, sessionId } = await paidReview();
    const stray = strayCheckout(sessionId);
    const duplicateIntent = pay(stray);
    await completed(stray);
    expect(await allPayments()).toHaveLength(2);
    expect(email.sendReviewReceivedEmail).toHaveBeenCalledTimes(1);
    expect(vi.mocked(email.sendAdminAlertEmail).mock.calls[0][1]).toContain(duplicateIntent);

    addRefund(duplicateIntent, "succeeded");
    await webhook("charge.refunded", { payment_intent: duplicateIntent });
    expect((await getReview(reviewId)).status).toBe("queued");
  });

  it("alerts instead of welcoming a payment for a cancelled review", async () => {
    const { reviewId, sessionId } = await startReview();
    await db.update(humanReviews).set({ status: "cancelled" }).where(eq(humanReviews.id, reviewId));
    pay(sessionId);
    await completed(sessionId);
    expect((await getReview(reviewId)).status).toBe("cancelled");
    expect(await allPayments()).toHaveLength(1);
    expect(email.sendReviewReceivedEmail).not.toHaveBeenCalled();
    expect(email.sendAdminAlertEmail).toHaveBeenCalledTimes(1);
  });

  it("does not start a review when the amount is wrong, nor charge again", async () => {
    const { reviewId, sessionId } = await startReview();
    sessions.get(sessionId).amount_total = 100;
    pay(sessionId);
    await completed(sessionId);
    expect((await getReview(reviewId)).status).toBe("pending");
    expect(email.sendAdminAlertEmail).toHaveBeenCalledTimes(1);
    expect((await submitReview()).statusCode).toBe(409);
  });

  it("compares our own currency when the customer paid in theirs", async () => {
    const { reviewId, sessionId } = await startReview();
    Object.assign(sessions.get(sessionId), {
      currency: "eur",
      amount_total: 23100,
      currency_conversion: { source_currency: "usd", amount_total: 25000 },
    });
    pay(sessionId);
    await completed(sessionId);
    expect((await getReview(reviewId)).status).toBe("queued");
    expect((await allPayments())[0]).toMatchObject({ amount: 25000, currency: "usd" });
  });

  it("alerts when the review no longer exists", async () => {
    const { sessionId } = await startReview();
    await db.delete(humanReviews);
    pay(sessionId);
    expect((await completed(sessionId)).statusCode).toBe(200);
    expect(email.sendAdminAlertEmail).toHaveBeenCalledTimes(1);
  });

  it("asks Stripe to retry when it can't be reached", async () => {
    const { sessionId } = await startReview();
    pay(sessionId);
    vi.mocked(stripe.checkout.sessions.retrieve).mockRejectedValueOnce(new Error("timeout"));
    expect((await completed(sessionId)).statusCode).toBe(500);
    expect((await completed(sessionId)).statusCode).toBe(200);
    expect(await allPayments()).toHaveLength(1);
  });

  it("reports unpaid, processing and paid truthfully after checkout", async () => {
    const { reviewId, sessionId } = await startReview();
    const sync = async () => (await post(`/api/cases/${caseId}/sync`)).json();
    expect(await sync()).toMatchObject({ status: "pending", reviewProcessing: false });
    pay(sessionId, "processing");
    expect(await sync()).toMatchObject({ status: "pending", reviewProcessing: true });
    sessions.get(sessionId).payment_status = "paid";
    expect(await sync()).toMatchObject({ status: "queued", reviewProcessing: false });
  });

  it("emails the customer when a delayed payment fails, unless they already moved on", async () => {
    const { reviewId, sessionId } = await startReview();
    pay(sessionId, "requires_payment_method");
    await webhook("checkout.session.async_payment_failed", { id: sessionId });
    expect(email.sendPaymentFailedEmail).toHaveBeenCalledTimes(1);
    await submitReview();
    await webhook("checkout.session.async_payment_failed", { id: sessionId });
    expect(email.sendPaymentFailedEmail).toHaveBeenCalledTimes(1);
  });
});

describe("refunds", () => {
  const refund = (reviewId: string) => post(`/api/admin/reviews/${reviewId}/refund`, { kind: "review" });

  it("refunds once and cancels the review, even with a double click and a webhook", async () => {
    const { reviewId, paymentIntentId } = await paidReview();
    await Promise.all([refund(reviewId), refund(reviewId)]);
    await webhook("charge.refunded", { payment_intent: paymentIntentId });
    expect(refunds).toHaveLength(1);
    expect((await getReview(reviewId)).status).toBe("cancelled");
    expect((await allPayments())[0].status).toBe("refunded");
    expect(email.sendAdminAlertEmail).toHaveBeenCalledTimes(1);
  });

  it("makes Stripe retry a refund that arrives before its payment", async () => {
    const { reviewId, sessionId } = await startReview();
    const paymentIntentId = pay(sessionId);
    addRefund(paymentIntentId, "succeeded");
    expect((await webhook("charge.refunded", { payment_intent: paymentIntentId })).statusCode).toBe(500);
    await completed(sessionId);
    expect((await webhook("charge.refunded", { payment_intent: paymentIntentId })).statusCode).toBe(200);
    expect((await getReview(reviewId)).status).toBe("cancelled");
  });

  it("ignores refunds that aren't ours, and partial refunds", async () => {
    expect((await webhook("charge.refunded", { payment_intent: "pi_other" })).statusCode).toBe(200);
    const { reviewId, paymentIntentId } = await paidReview();
    addRefund(paymentIntentId, "succeeded", 5000);
    await webhook("charge.refunded", { payment_intent: paymentIntentId });
    expect((await getReview(reviewId)).status).toBe("queued");
    expect((await allPayments())[0].status).toBe("succeeded");
  });

  it("waits for a pending refund to succeed", async () => {
    const { reviewId, paymentIntentId } = await paidReview();
    refundStatus = "pending";
    expect((await refund(reviewId)).json()).toEqual({ refunded: false });
    expect((await getReview(reviewId)).status).toBe("queued");
    refunds[0].status = "succeeded";
    await webhook("refund.updated", { payment_intent: paymentIntentId });
    expect((await getReview(reviewId)).status).toBe("cancelled");
  });

  it("reports a failed refund and lets the admin retry it", async () => {
    const { reviewId } = await paidReview();
    refundStatus = "failed";
    expect((await refund(reviewId)).statusCode).toBe(502);
    refundStatus = "succeeded";
    expect((await refund(reviewId)).json()).toEqual({ refunded: true });
  });

  it("reopens the payment and alerts when a refund fails after looking successful", async () => {
    const { reviewId } = await paidReview();
    await refund(reviewId);
    refunds[0].status = "failed";
    await webhook("refund.failed", refunds[0]);
    expect((await allPayments())[0].status).toBe("succeeded");
    expect(vi.mocked(email.sendAdminAlertEmail).mock.calls.at(-1)![0]).toBe("Refund failed");
  });
});
