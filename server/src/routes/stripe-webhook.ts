import type { FastifyInstance } from "fastify";
import type Stripe from "stripe";
import { appConfig } from "../config/index.js";
import {
  stripe,
  syncCheckoutSession,
  handleAsyncPaymentFailed,
  syncRefunds,
  handleRefundFailed,
  alertDispute,
} from "../utils/stripe.js";

/**
 * POST /api/stripe/webhook
 *
 * Stripe signs the exact raw bytes of the body, so this route lives in its own encapsulated plugin with a
 * JSON content-type parser that keeps the body as a Buffer. This does not affect any other route.
 */
export async function stripeWebhookRoutes(fastify: FastifyInstance) {
  fastify.addContentTypeParser("application/json", { parseAs: "buffer" }, (_request, body, done) => {
    done(null, body);
  });

  fastify.post("/api/stripe/webhook", { config: { rateLimit: false } }, async (request, reply) => {
    const signature = request.headers["stripe-signature"];
    if (!signature || typeof signature !== "string" || !appConfig.stripe.webhookSecret) {
      return reply.status(400).send({ error: "Missing signature or webhook secret" });
    }

    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(request.body as Buffer, signature, appConfig.stripe.webhookSecret);
    } catch (error) {
      request.log.warn(error, "Stripe webhook signature verification failed");
      return reply.status(400).send({ error: "Invalid signature" });
    }

    try {
      switch (event.type) {
        // Events can be late, duplicated or out of order, so handlers read the current object from Stripe by id.
        case "checkout.session.completed":
        case "checkout.session.async_payment_succeeded": {
          const sessionId = event.data.object.id;
          const result = await syncCheckoutSession(sessionId);
          request.log.info({ sessionId, ...result }, "Processed Stripe checkout session");
          break;
        }
        case "checkout.session.async_payment_failed": {
          const sessionId = event.data.object.id;
          const result = await handleAsyncPaymentFailed(sessionId);
          request.log.info({ sessionId, ...result }, "Checkout payment failed");
          break;
        }
        case "checkout.session.expired": {
          // Nothing to undo: the review stays "pending" and the customer can start a new checkout from their dashboard.
          request.log.info({ sessionId: event.data.object.id }, "Checkout session expired");
          break;
        }
        case "charge.refunded":
        case "refund.updated": {
          const ref = event.data.object.payment_intent;
          const paymentIntentId = typeof ref === "string" ? ref : ref?.id;
          if (paymentIntentId) {
            const result = await syncRefunds(paymentIntentId);
            request.log.info({ paymentIntentId, ...result }, "Processed Stripe refund");
          }
          break;
        }
        case "refund.failed": {
          await handleRefundFailed(event.data.object);
          request.log.warn({ refundId: event.data.object.id }, "Stripe refund failed");
          break;
        }
        case "charge.dispute.created": {
          await alertDispute(event.data.object as Stripe.Dispute);
          break;
        }
        default:
          request.log.debug({ type: event.type }, "Ignoring unhandled Stripe event type");
      }
    } catch (error) {
      // Returning 500 makes Stripe retry, which is what we want for transient failures and for refunds that arrive
      // before their payment has been recorded.
      request.log.error(error, "Error processing Stripe webhook event");
      return reply.status(500).send({ error: "Webhook handler failed" });
    }

    return reply.status(200).send({ received: true });
  });
}
