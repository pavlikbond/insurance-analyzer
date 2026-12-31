import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import { user, type Role } from "../db/auth-schema.js";
import { callAttempts, calls } from "../db/schema.js";
import { ErrorCode } from "../types/index.js";
import { RequestError } from "./errors.js";
import type { Transaction } from "./roles.js";

export type Call = typeof calls.$inferSelect;
type Attempt = typeof callAttempts.$inferSelect;
type Actor = { id: string; role: Role };

export interface PaidCall extends Call {
  claimer: { id: string; name: string } | null;
  /** Newest first. */
  attempts: (Attempt & { madeByName: string | null })[];
  /** When the customer was reached. A call has no stored "completed" status, so the two can't disagree. */
  completedAt: Date | null;
}

const displayName = (person: { name: string; email: string }) => person.name || person.email;

/** The paid call of each case, with everything logged about it. Staff only: customers just get the times. */
export async function paidCallsByCase(caseIds: string[]): Promise<Map<string, PaidCall>> {
  if (caseIds.length === 0) return new Map();
  const rows = await db
    .select({ call: calls, claimer: { id: user.id, name: user.name, email: user.email } })
    .from(calls)
    .leftJoin(user, eq(calls.claimedBy, user.id))
    .where(and(inArray(calls.caseId, caseIds), eq(calls.status, "paid")))
    .orderBy(asc(calls.createdAt));
  const attempts = rows.length
    ? await db
        .select({ attempt: callAttempts, name: user.name, email: user.email })
        .from(callAttempts)
        .leftJoin(user, eq(callAttempts.madeBy, user.id))
        .where(inArray(callAttempts.callId, rows.map((r) => r.call.id)))
        .orderBy(desc(callAttempts.madeAt), desc(callAttempts.createdAt))
    : [];
  return new Map(
    rows.map(({ call, claimer }) => {
      const own = attempts
        .filter((a) => a.attempt.callId === call.id)
        .map((a) => ({ ...a.attempt, madeByName: a.name || a.email }));
      return [
        call.caseId,
        {
          ...call,
          claimer: claimer && { id: claimer.id, name: displayName(claimer) },
          attempts: own,
          completedAt: own.find((a) => a.outcome === "talked")?.madeAt ?? null,
        },
      ];
    })
  );
}

const conflict = (message: string) => new RequestError(409, ErrorCode.CONFLICT, message);

/** Lock a paid call, so that claiming, scheduling, logging and refunding it happen one after another. */
async function lockPaidCall(tx: Transaction, id: string) {
  const [call] = await tx.select().from(calls).where(eq(calls.id, id)).for("update");
  if (!call) throw new RequestError(404, ErrorCode.NOT_FOUND, "Call not found");
  if (call.status !== "paid") throw conflict(call.status === "refunded" ? "This call was refunded" : "This call isn't paid for");
  const [talked] = await tx
    .select({ id: callAttempts.id })
    .from(callAttempts)
    .where(and(eq(callAttempts.callId, id), eq(callAttempts.outcome, "talked")));
  return { ...call, isCompleted: !!talked };
}

/** Lock a call for whoever claimed it. Admins can step in, for example when that person is away. */
async function lockClaimedCall(tx: Transaction, id: string, actor: Actor) {
  const call = await lockPaidCall(tx, id);
  if (call.claimedBy !== actor.id && actor.role !== "admin") {
    throw call.claimedBy ? conflict("Someone else has claimed this call") : conflict("Claim this call first");
  }
  return call;
}

const save = (tx: Transaction, id: string, values: Partial<Call>) =>
  tx.update(calls).set({ ...values, updatedAt: new Date() }).where(eq(calls.id, id));

export async function claimCall(id: string, actor: Actor): Promise<void> {
  await db.transaction(async (tx) => {
    const call = await lockPaidCall(tx, id);
    if (call.claimedBy === actor.id) return;
    if (call.claimedBy) throw conflict("Someone else has already claimed this call");
    if (call.isCompleted) throw conflict("This call is already completed");
    await save(tx, id, { claimedBy: actor.id });
  });
}

/** Also removes the scheduled time, which was agreed with the person who claimed it. */
export async function unclaimCall(id: string, actor: Actor): Promise<void> {
  await db.transaction(async (tx) => {
    const call = await lockClaimedCall(tx, id, actor);
    if (call.isCompleted) throw conflict("This call is already completed");
    await save(tx, id, { claimedBy: null, scheduledAt: null });
  });
}

export async function scheduleCall(id: string, actor: Actor, scheduledAt: Date | null): Promise<void> {
  await db.transaction(async (tx) => {
    const call = await lockClaimedCall(tx, id, actor);
    if (!call.claimedBy) throw conflict("Claim this call first");
    if (call.isCompleted) throw conflict("This call is already completed");
    await save(tx, id, { scheduledAt });
  });
}

export type AttemptDetails = Pick<Attempt, "leftMessage" | "durationMinutes" | "notes" | "madeAt">;

export async function logAttempt(id: string, actor: Actor, attempt: AttemptDetails & Pick<Attempt, "outcome">): Promise<void> {
  await db.transaction(async (tx) => {
    const call = await lockClaimedCall(tx, id, actor);
    if (!call.claimedBy) throw conflict("Claim this call first");
    if (call.isCompleted) throw conflict("This call is already completed");
    await tx.insert(callAttempts).values({ callId: id, madeBy: actor.id, ...attempt });
  });
}

async function findAttempt(tx: Transaction, callId: string, attemptId: string): Promise<Attempt> {
  const [attempt] = await tx
    .select()
    .from(callAttempts)
    .where(and(eq(callAttempts.id, attemptId), eq(callAttempts.callId, callId)));
  if (!attempt) throw new RequestError(404, ErrorCode.NOT_FOUND, "Call attempt not found");
  return attempt;
}

/** Correct what was logged. `details` gets the outcome, which can't change: remove the attempt and log it again instead. */
export async function updateAttempt(
  callId: string,
  attemptId: string,
  actor: Actor,
  details: (outcome: Attempt["outcome"]) => AttemptDetails
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockClaimedCall(tx, callId, actor);
    const { outcome } = await findAttempt(tx, callId, attemptId);
    await tx.update(callAttempts).set({ ...details(outcome), updatedAt: new Date() }).where(eq(callAttempts.id, attemptId));
  });
}

/** For an attempt logged by mistake. Removing the one that completed the call makes it open again. */
export async function removeAttempt(callId: string, attemptId: string, actor: Actor): Promise<void> {
  await db.transaction(async (tx) => {
    await lockClaimedCall(tx, callId, actor);
    await findAttempt(tx, callId, attemptId);
    await tx.delete(callAttempts).where(eq(callAttempts.id, attemptId));
  });
}
