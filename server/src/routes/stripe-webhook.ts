import type { FastifyInstance } from "fastify";
import type Stripe from "stripe";
import { appConfig } from "../config/index.js";
import { stripe, fulfillCheckoutSession } from "../utils/stripe.js";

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
      if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
        const session = event.data.object as Stripe.Checkout.Session;
        const result = await fulfillCheckoutSession(session);
        request.log.info({ sessionId: session.id, ...result }, "Processed Stripe checkout session");
      }
    } catch (error) {
      // Returning 500 makes Stripe retry, which is what we want for transient DB failures.
      request.log.error(error, "Error processing Stripe webhook event");
      return reply.status(500).send({ error: "Webhook handler failed" });
    }

    return reply.status(200).send({ received: true });
  });
}
