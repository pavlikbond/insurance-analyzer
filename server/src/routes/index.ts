import type { FastifyInstance } from "fastify";
import { authRoutes } from "./auth";
import { policiesRoutes } from "./policies";
import { userRoutes } from "./user";
import { analysesRoutes } from "./analyses";
import { reviewsRoutes } from "./reviews";
import { adminReviewsRoutes } from "./admin-reviews";
import { adminPeopleRoutes } from "./admin-people";
import { invitationsRoutes } from "./invitations";
import { stripeWebhookRoutes } from "./stripe-webhook";

export async function registerRoutes(fastify: FastifyInstance) {
  // Register Better Auth routes (must be registered early to handle /api/auth/*)
  await fastify.register(authRoutes);

  // Register policy routes
  await fastify.register(policiesRoutes);

  // Register user routes
  await fastify.register(userRoutes);

  // Register analysis routes
  await fastify.register(analysesRoutes);

  // Human review flow (customer-facing)
  await fastify.register(reviewsRoutes);

  // Reviewer / admin dashboard API
  await fastify.register(adminReviewsRoutes);

  // People, roles and invitations (admins), and accepting an invitation
  await fastify.register(adminPeopleRoutes);
  await fastify.register(invitationsRoutes);

  // Stripe webhook (encapsulated: it needs the raw request body for signature verification)
  await fastify.register(stripeWebhookRoutes);
}
