import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { and, count, desc, eq, exists, ilike, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/index.js";
import { ROLES, STAFF_ROLES, staffInvitations, user } from "../db/auth-schema.js";
import { cases, documents, humanReviews } from "../db/schema.js";
import { requireAdmin } from "../middleware/auth.js";
import { ErrorCode } from "../types/index.js";
import { sendInvitationEmail } from "../utils/email.js";
import { handleErrors, RequestError } from "../utils/errors.js";
import {
  cancelInvitation,
  createInvitation,
  invitationStatus,
  replaceInvitation,
  type Invitation,
} from "../utils/invitations.js";
import { changeRole } from "../utils/roles.js";

const PAGE_SIZE = 50;

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new RequestError(400, ErrorCode.VALIDATION_ERROR, parsed.error.issues[0]?.message ?? "Invalid request");
  }
  return parsed.data;
}

function invitationId(request: FastifyRequest): string {
  const { id } = request.params as { id: string };
  if (!z.uuid().safeParse(id).success) throw new RequestError(404, ErrorCode.NOT_FOUND, "Invitation not found");
  return id;
}

const serializeInvitation = (invitation: Invitation) => ({
  id: invitation.id,
  email: invitation.email,
  role: invitation.role,
  status: invitationStatus(invitation),
  createdAt: invitation.createdAt.toISOString(),
  expiresAt: invitation.expiresAt.toISOString(),
});

const listSchema = z.object({ search: z.string().trim().max(200).default("") });

/** GET /api/admin/people?search= — accounts by name or email: admins first, then reviewers, then the newest customers. */
async function listPeople(request: FastifyRequest, reply: FastifyReply) {
  await requireAdmin(request, reply);
  if (!request.user) return;
  const { search } = parse(listSchema, request.query);

  const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
  const where = search ? or(ilike(user.email, pattern), ilike(user.name, pattern)) : undefined;
  const people = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      role: user.role,
      createdAt: user.createdAt,
      // Staff can't see their own cases, so admins are told before promoting an account that has some
      hasOwnData: sql<boolean>`${or(
        exists(
          db.select().from(cases).innerJoin(documents, eq(documents.caseId, cases.id))
            .where(and(eq(cases.userId, user.id), eq(documents.isDeleted, false)))
        ),
        exists(
          db.select().from(cases).innerJoin(humanReviews, eq(humanReviews.caseId, cases.id)).where(eq(cases.userId, user.id))
        )
      )}`,
    })
    .from(user)
    .where(where)
    .orderBy(sql`case ${user.role} when 'admin' then 0 when 'reviewer' then 1 else 2 end`, desc(user.createdAt))
    .limit(PAGE_SIZE);
  const [{ total }] = await db.select({ total: count() }).from(user).where(where);
  return reply.status(200).send({ people, total });
}

const roleSchema = z.object({ role: z.enum(ROLES, `role must be one of: ${ROLES.join(", ")}`) });

/** PATCH /api/admin/people/:id/role */
async function updateRole(request: FastifyRequest, reply: FastifyReply) {
  await requireAdmin(request, reply);
  if (!request.user) return;
  const { id } = request.params as { id: string };
  const { role } = parse(roleSchema, request.body);
  await changeRole(request.user.id, id, role);
  return reply.status(200).send({ success: true, role });
}

/** GET /api/admin/invitations — newest first. Cancelled ones are left out. */
async function listInvitations(request: FastifyRequest, reply: FastifyReply) {
  await requireAdmin(request, reply);
  if (!request.user) return;
  const rows = await db
    .select()
    .from(staffInvitations)
    .where(sql`${staffInvitations.cancelledAt} is null`)
    .orderBy(desc(staffInvitations.createdAt))
    .limit(PAGE_SIZE);
  return reply.status(200).send({ invitations: rows.map(serializeInvitation) });
}

/** Emails the link, and returns it so the admin can pass it on themselves. This is the only time it can be shown. */
async function sendInvitation(reply: FastifyReply, { invitation, link }: { invitation: Invitation; link: string }) {
  const emailSent = await sendInvitationEmail({ email: invitation.email, role: invitation.role, link, expiresAt: invitation.expiresAt });
  return reply.status(201).send({ invitation: serializeInvitation(invitation), link, emailSent });
}

const inviteSchema = z.object({
  email: z.string().trim().max(320).pipe(z.email("Enter a valid email address")),
  role: z.enum(STAFF_ROLES, `role must be one of: ${STAFF_ROLES.join(", ")}`),
});

/** POST /api/admin/invitations */
async function invite(request: FastifyRequest, reply: FastifyReply) {
  await requireAdmin(request, reply);
  if (!request.user) return;
  const { email, role } = parse(inviteSchema, request.body);
  return sendInvitation(reply, await createInvitation(request.user.id, email, role));
}

/** POST /api/admin/invitations/:id/replace — the old link stops working. */
async function replace(request: FastifyRequest, reply: FastifyReply) {
  await requireAdmin(request, reply);
  if (!request.user) return;
  return sendInvitation(reply, await replaceInvitation(request.user.id, invitationId(request)));
}

/** POST /api/admin/invitations/:id/cancel */
async function cancel(request: FastifyRequest, reply: FastifyReply) {
  await requireAdmin(request, reply);
  if (!request.user) return;
  await cancelInvitation(request.user.id, invitationId(request));
  return reply.status(200).send({ success: true });
}

export async function adminPeopleRoutes(fastify: FastifyInstance) {
  fastify.get("/api/admin/people", handleErrors("Failed to fetch people", listPeople));
  fastify.patch("/api/admin/people/:id/role", handleErrors("Failed to change the role", updateRole));
  fastify.get("/api/admin/invitations", handleErrors("Failed to fetch invitations", listInvitations));
  fastify.post("/api/admin/invitations", handleErrors("Failed to create the invitation", invite));
  fastify.post("/api/admin/invitations/:id/replace", handleErrors("Failed to replace the invitation", replace));
  fastify.post("/api/admin/invitations/:id/cancel", handleErrors("Failed to cancel the invitation", cancel));
}
