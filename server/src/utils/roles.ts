import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { roleChanges, staffInvitations, user, type Role, type StaffRole } from "../db/auth-schema.js";
import { ErrorCode } from "../types/index.js";
import { RequestError } from "./errors.js";

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const RANK: Record<Role, number> = { customer: 0, reviewer: 1, admin: 2 };

/** Whether someone with role `current` can already do everything `wanted` allows. */
export function includesRole(current: Role, wanted: Role): boolean {
  return RANK[current] >= RANK[wanted];
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** Matches accounts by email, ignoring case. */
export const hasEmail = (email: string) => eq(sql`lower(${user.email})`, normalizeEmail(email));

export const isOpenInvitation = and(isNull(staffInvitations.acceptedAt), isNull(staffInvitations.cancelledAt));

/** Email addresses of everyone who currently has one of these roles. */
export async function getStaffEmails(roles: StaffRole[]): Promise<string[]> {
  const rows = await db.select({ email: user.email }).from(user).where(inArray(user.role, roles)).orderBy(asc(user.createdAt));
  return rows.map((row) => row.email);
}

/** Sets a role and logs it. The caller must hold a lock on the account's row. */
export async function setRole(
  tx: Transaction,
  account: { id: string; email: string; role: Role },
  role: Role,
  source: (typeof roleChanges.$inferInsert)["source"],
  changedBy: string | null
): Promise<void> {
  await tx.update(user).set({ role }).where(eq(user.id, account.id));
  await tx
    .insert(roleChanges)
    .values({ userId: account.id, email: account.email, fromRole: account.role, toRole: role, source, changedBy });
}

/**
 * An admin changes someone else's role.
 *
 * The last admin can't be removed: nobody can change their own role, so whoever does the removing stays an admin. For
 * that to hold when two admins remove each other at the same moment, all admin rows are locked first. The second
 * request waits, then finds that its own sender is no longer an admin.
 */
export async function changeRole(actorId: string, targetId: string, role: Role): Promise<void> {
  await db.transaction(async (tx) => {
    const locked = await tx
      .select({ id: user.id, email: user.email, role: user.role })
      .from(user)
      .where(or(eq(user.role, "admin"), eq(user.id, targetId)))
      .orderBy(asc(user.id))
      .for("update");
    if (!locked.some((row) => row.id === actorId && row.role === "admin")) {
      throw new RequestError(403, ErrorCode.FORBIDDEN, "Admin access required");
    }
    if (targetId === actorId) {
      throw new RequestError(409, ErrorCode.CONFLICT, "You can't change your own role. Ask another admin to do it.");
    }
    const target = locked.find((row) => row.id === targetId);
    if (!target) throw new RequestError(404, ErrorCode.NOT_FOUND, "Account not found");
    if (target.role === role) return;

    await setRole(tx, target, role, "admin", actorId);
    // Leave no way back to the old access: neither an invitation they hold nor, for a former admin, one they sent.
    const theirs = eq(staffInvitations.email, normalizeEmail(target.email));
    await tx
      .update(staffInvitations)
      .set({ cancelledAt: new Date() })
      .where(and(isOpenInvitation, target.role === "admin" ? or(theirs, eq(staffInvitations.invitedBy, targetId)) : theirs));
  });
}

/** Makes an existing account an admin, for the `admin:grant` command. Returns its previous role, or null if there is none. */
export async function grantAdmin(email: string): Promise<Role | null> {
  return db.transaction(async (tx) => {
    const [account] = await tx
      .select({ id: user.id, email: user.email, role: user.role })
      .from(user)
      .where(hasEmail(email))
      .for("update");
    if (!account) return null;
    if (account.role !== "admin") await setRole(tx, account, "admin", "command", null);
    return account.role;
  });
}
