import { createHash, randomBytes } from "node:crypto";
import { and, eq, lt, ne } from "drizzle-orm";
import { db } from "../db/index.js";
import { account, session, staffInvitations, user, type StaffRole } from "../db/auth-schema.js";
import { appConfig } from "../config/index.js";
import { ErrorCode } from "../types/index.js";
import { auth } from "./auth.js";
import { RequestError } from "./errors.js";
import { hasEmail, includesRole, isOpenInvitation, normalizeEmail, setRole, type Transaction } from "./roles.js";

export type Invitation = typeof staffInvitations.$inferSelect;

const VALID_FOR_MS = 7 * 24 * 60 * 60 * 1000;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export type InvitationStatus = "pending" | "accepted" | "cancelled" | "expired";

export function invitationStatus(invitation: Invitation): InvitationStatus {
  if (invitation.acceptedAt) return "accepted";
  if (invitation.cancelledAt) return "cancelled";
  return invitation.expiresAt <= new Date() ? "expired" : "pending";
}

// ---- For admins ----

/** Checks the sender is still an admin and stays one until the transaction ends, so a revoked admin can't invite anyone. */
async function lockActingAdmin(tx: Transaction, actorId: string): Promise<void> {
  const [actor] = await tx.select({ role: user.role }).from(user).where(eq(user.id, actorId)).for("share");
  if (actor?.role !== "admin") throw new RequestError(403, ErrorCode.FORBIDDEN, "Admin access required");
}

/** Stores a new invitation. The link is only available now: the database keeps just the token's hash. */
async function insertInvitation(tx: Transaction, actorId: string, email: string, role: StaffRole) {
  const [existing] = await tx.select({ role: user.role }).from(user).where(hasEmail(email));
  if (existing && includesRole(existing.role, role)) {
    throw new RequestError(409, ErrorCode.CONFLICT, `${email} already has ${existing.role} access.`);
  }
  const token = randomBytes(32).toString("base64url");
  const [invitation] = await tx
    .insert(staffInvitations)
    .values({ email, role, tokenHash: hashToken(token), invitedBy: actorId, expiresAt: new Date(Date.now() + VALID_FOR_MS) })
    .onConflictDoNothing()
    .returning();
  if (!invitation) {
    throw new RequestError(409, ErrorCode.CONFLICT, `${email} already has an open invitation. Replace it to get a new link.`);
  }
  return { invitation, link: `${appConfig.frontendOrigin}/invite/${token}` };
}

export async function createInvitation(actorId: string, rawEmail: string, role: StaffRole) {
  const email = normalizeEmail(rawEmail);
  return db.transaction(async (tx) => {
    await lockActingAdmin(tx, actorId);
    // An expired invitation doesn't stand in the way of a new one
    await tx
      .update(staffInvitations)
      .set({ cancelledAt: new Date() })
      .where(and(eq(staffInvitations.email, email), isOpenInvitation, lt(staffInvitations.expiresAt, new Date())));
    return insertInvitation(tx, actorId, email, role);
  });
}

async function cancelInTransaction(tx: Transaction, actorId: string, id: string): Promise<Invitation> {
  await lockActingAdmin(tx, actorId);
  const [cancelled] = await tx
    .update(staffInvitations)
    .set({ cancelledAt: new Date() })
    .where(and(eq(staffInvitations.id, id), isOpenInvitation))
    .returning();
  if (cancelled) return cancelled;
  const [existing] = await tx.select().from(staffInvitations).where(eq(staffInvitations.id, id));
  if (!existing) throw new RequestError(404, ErrorCode.NOT_FOUND, "Invitation not found");
  throw new RequestError(409, ErrorCode.CONFLICT, `This invitation was already ${invitationStatus(existing)}.`);
}

export async function cancelInvitation(actorId: string, id: string): Promise<void> {
  await db.transaction((tx) => cancelInTransaction(tx, actorId, id));
}

/** Cancels an invitation and creates a new one, with a new link and expiry date, for the same person and role. */
export async function replaceInvitation(actorId: string, id: string) {
  return db.transaction(async (tx) => {
    const { email, role } = await cancelInTransaction(tx, actorId, id);
    return insertInvitation(tx, actorId, email, role);
  });
}

// ---- For the invited person ----

/** Throws unless the invitation can still be accepted. Says nothing about who it was for. */
function assertUsable(invitation: Invitation | undefined): asserts invitation is Invitation {
  if (!invitation) throw new RequestError(404, ErrorCode.NOT_FOUND, "This invitation link is not valid.");
  switch (invitationStatus(invitation)) {
    case "accepted":
      throw new RequestError(410, ErrorCode.INVITATION_USED, "This invitation has already been used.");
    case "cancelled":
      throw new RequestError(410, ErrorCode.INVITATION_CANCELLED, "This invitation was cancelled or replaced by a newer one.");
    case "expired":
      throw new RequestError(410, ErrorCode.INVITATION_EXPIRED, "This invitation has expired.");
  }
}

export async function lookUpInvitation(token: string): Promise<{ email: string; role: StaffRole }> {
  const [invitation] = await db.select().from(staffInvitations).where(eq(staffInvitations.tokenHash, hashToken(token)));
  assertUsable(invitation);
  return { email: invitation.email, role: invitation.role };
}

/**
 * Accepts an invitation for the signed-in account.
 *
 * Someone else may have registered the invited address first, with a password they know, and its owner may have opened
 * the confirmation link. Two rules keep them out:
 * - If the account has a password, the person holding the link must prove they know it. If it isn't theirs, they first
 *   have to replace it with "Forgot password", which goes to the invited mailbox. This also covers signing in through
 *   Google to an account that has somebody else's password.
 * - Every other session of the account ends.
 */
export async function acceptInvitation(
  signedIn: { id: string; sessionId: string },
  token: string,
  password: string | undefined
): Promise<StaffRole> {
  const { password: hasher } = await auth.$context;
  return db.transaction(async (tx) => {
    // Lock the account before the invitation, in the same order as changeRole
    const [me] = await tx
      .select({ id: user.id, email: user.email, role: user.role })
      .from(user)
      .where(eq(user.id, signedIn.id))
      .for("update");
    if (!me) throw new RequestError(401, ErrorCode.UNAUTHORIZED, "Authentication required");

    const [invitation] = await tx
      .select()
      .from(staffInvitations)
      .where(eq(staffInvitations.tokenHash, hashToken(token)))
      .for("update");
    assertUsable(invitation);
    if (normalizeEmail(me.email) !== invitation.email) {
      throw new RequestError(403, ErrorCode.WRONG_ACCOUNT, `This invitation is for ${invitation.email}. Sign in with that email to accept it.`);
    }
    if (includesRole(me.role, invitation.role)) {
      throw new RequestError(409, ErrorCode.CONFLICT, `Your account already has ${me.role} access.`);
    }

    const credentials = await tx
      .select({ hash: account.password })
      .from(account)
      .where(and(eq(account.userId, me.id), eq(account.providerId, "credential")))
      .for("update");
    for (const { hash } of credentials) {
      if (!hash) continue;
      if (!password) throw new RequestError(400, ErrorCode.PASSWORD_REQUIRED, "Enter your password to accept.");
      if (!(await hasher.verify({ hash, password }))) {
        throw new RequestError(400, ErrorCode.PASSWORD_INCORRECT, "That password is not correct.");
      }
    }

    await tx.delete(session).where(and(eq(session.userId, me.id), ne(session.id, signedIn.sessionId)));
    await tx
      .update(staffInvitations)
      .set({ acceptedAt: new Date(), acceptedBy: me.id })
      .where(eq(staffInvitations.id, invitation.id));
    await setRole(tx, me, invitation.role, "invitation", invitation.invitedBy);
    return invitation.role;
  });
}
