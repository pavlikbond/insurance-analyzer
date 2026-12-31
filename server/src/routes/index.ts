import type { FastifyInstance } from "fastify";
import { authRoutes } from "./auth";
import { casesRoutes } from "./cases";
import { userRoutes } from "./user";
import { adminReviewsRoutes } from "./admin-reviews";
import { adminCallsRoutes } from "./admin-calls";
import { adminPeopleRoutes } from "./admin-people";
import { invitationsRoutes } from "./invitations";
import { stripeWebhookRoutes } from "./stripe-webhook";

export async function registerRoutes(fastify: FastifyInstance) {
  // Register Better Auth routes (must be registered early to handle /api/auth/*)
  await fastify.register(authRoutes);

  // Register user routes
  await fastify.register(userRoutes);

  // Cases: documents, reviews, calls and payments (customer-facing)
  await fastify.register(casesRoutes);

  // Reviewer / admin dashboard API
  await fastify.register(adminReviewsRoutes);
  await fastify.register(adminCallsRoutes);

  // People, roles and invitations (admins), and accepting an invitation
  await fastify.register(adminPeopleRoutes);
  await fastify.register(invitationsRoutes);

  // Stripe webhook (encapsulated: it needs the raw request body for signature verification)
  await fastify.register(stripeWebhookRoutes);
}
