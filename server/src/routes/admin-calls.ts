import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireReviewer } from "../middleware/auth.js";
import { ErrorCode, type User } from "../types/index.js";
import { claimCall, logAttempt, removeAttempt, scheduleCall, unclaimCall, updateAttempt, type AttemptDetails } from "../utils/calls.js";
import { handleErrors, parse, RequestError } from "../utils/errors.js";

type Params = { id: string; attemptId?: string };

/** Clocks differ a little between a reviewer's computer and the server. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

const scheduleSchema = z.object({
  scheduledAt: z.iso
    .datetime({ offset: true, error: "Enter a valid date and time" })
    .transform((v) => new Date(v))
    .refine((d) => d.getTime() > Date.now(), "Choose a time in the future")
    .nullable(),
});

const madeAt = z.iso
  .datetime({ offset: true, error: "Enter a valid date and time" })
  .transform((v) => new Date(v))
  .refine((d) => d.getTime() < Date.now() + CLOCK_SKEW_MS, "The call can't be in the future");
const notes = z.string().trim().max(20_000);

const talkedSchema = z.object({
  madeAt,
  durationMinutes: z
    .number("Enter how many minutes the call took")
    .int("Enter whole minutes")
    .min(1, "Enter how many minutes the call took")
    .max(600, "That's longer than 10 hours"),
  notes: notes.min(1, "Write what was discussed"),
});
const noAnswerSchema = z.object({ madeAt, leftMessage: z.boolean(), notes: notes.default("") });
const outcomeSchema = z.object({ outcome: z.enum(["talked", "no_answer"]) });

function parseDetails(outcome: "talked" | "no_answer", body: unknown): AttemptDetails {
  return outcome === "talked"
    ? { ...parse(talkedSchema, body), leftMessage: false }
    : { ...parse(noAnswerSchema, body), durationMinutes: null };
}

/** A route about one call, for reviewers and admins. */
function callRoute(failureMessage: string, action: (params: Required<Params>, user: User, body: unknown) => Promise<void>) {
  return handleErrors(failureMessage, async (request: FastifyRequest, reply: FastifyReply) => {
    await requireReviewer(request, reply);
    if (!request.user) return;
    const { id, attemptId = "" } = request.params as Params;
    if (![id, ...(attemptId ? [attemptId] : [])].every((v) => z.uuid().safeParse(v).success)) {
      throw new RequestError(404, ErrorCode.NOT_FOUND, "Call not found");
    }
    await action({ id, attemptId }, request.user, request.body);
    return reply.status(200).send({ success: true });
  });
}

/** Paid calls: who makes them, when, and what happened. The review page shows them; see `getReviewAdmin`. */
export async function adminCallsRoutes(fastify: FastifyInstance) {
  fastify.post("/api/admin/calls/:id/claim", callRoute("Failed to claim the call", ({ id }, user) => claimCall(id, user)));
  fastify.post("/api/admin/calls/:id/unclaim", callRoute("Failed to unclaim the call", ({ id }, user) => unclaimCall(id, user)));
  fastify.patch(
    "/api/admin/calls/:id",
    callRoute("Failed to schedule the call", ({ id }, user, body) => scheduleCall(id, user, parse(scheduleSchema, body).scheduledAt))
  );
  fastify.post(
    "/api/admin/calls/:id/attempts",
    callRoute("Failed to log the call", ({ id }, user, body) => {
      const { outcome } = parse(outcomeSchema, body);
      return logAttempt(id, user, { outcome, ...parseDetails(outcome, body) });
    })
  );
  fastify.patch(
    "/api/admin/calls/:id/attempts/:attemptId",
    callRoute("Failed to save the call log", ({ id, attemptId }, user, body) =>
      updateAttempt(id, attemptId, user, (outcome) => parseDetails(outcome, body))
    )
  );
  fastify.delete(
    "/api/admin/calls/:id/attempts/:attemptId",
    callRoute("Failed to remove the call log", ({ id, attemptId }, user) => removeAttempt(id, attemptId, user))
  );
}
