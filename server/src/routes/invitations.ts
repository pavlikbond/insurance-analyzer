import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { ErrorCode } from "../types/index.js";
import { handleErrors, RequestError } from "../utils/errors.js";
import { acceptInvitation, lookUpInvitation } from "../utils/invitations.js";

// The token travels in the body, never in the URL, so it can't end up in request logs.
const bodySchema = z.object({ token: z.string().min(1).max(200), password: z.string().max(200).optional() });

function parseBody(request: FastifyRequest) {
  const parsed = bodySchema.safeParse(request.body);
  if (!parsed.success) throw new RequestError(400, ErrorCode.VALIDATION_ERROR, "This invitation link is not valid.");
  return parsed.data;
}

/** POST /api/invitations/lookup — who an invitation is for. Works signed out; shows only the invited email and role. */
async function lookup(request: FastifyRequest, reply: FastifyReply) {
  return reply.status(200).send(await lookUpInvitation(parseBody(request).token));
}

/** POST /api/invitations/accept — signed in with the invited email. `password` is needed if the account has one. */
async function accept(request: FastifyRequest, reply: FastifyReply) {
  await requireAuth(request, reply);
  if (!request.user) return;
  const { token, password } = parseBody(request);
  return reply.status(200).send({ role: await acceptInvitation(request.user, token, password) });
}

export async function invitationsRoutes(fastify: FastifyInstance) {
  const config = { rateLimit: { max: 20, timeWindow: "1 minute" } };
  fastify.post("/api/invitations/lookup", { config }, handleErrors("Failed to look up the invitation", lookup));
  fastify.post("/api/invitations/accept", { config }, handleErrors("Failed to accept the invitation", accept));
}
