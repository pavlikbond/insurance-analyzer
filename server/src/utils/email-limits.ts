import { createHmac } from "node:crypto";
import { and, lt, lte, or, sql } from "drizzle-orm";
import { appConfig } from "../config/index.js";
import { accountEmailSends, type AccountEmailKind } from "../db/auth-schema.js";
import { db } from "../db/index.js";
import { normalizeEmail } from "./roles.js";

// The "Check your email" screen counts down the same minute (src/components/CheckEmail.tsx)
const MIN_GAP_MS = 60 * 1000;
const WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_PER_WINDOW = 10;

/** Keyed with the server's secret, so the table can't be searched for a known address. */
const hashRecipient = (email: string) =>
  createHmac("sha256", appConfig.betterAuth.secret).update(`account-email:${normalizeEmail(email)}`).digest("hex");

/**
 * Whether this address may be sent another email of this kind now, counting it if so. Limits what anyone can make us
 * send to one person, whatever address they ask from. Each kind counts separately, so flooding someone with
 * confirmation emails can't block their password reset.
 *
 * If the check itself fails, the email is allowed: the limits per IP still apply, and people can still get in.
 */
export async function allowAccountEmail(kind: AccountEmailKind, email: string): Promise<boolean> {
  try {
    const now = new Date();
    const windowStart = new Date(now.getTime() - WINDOW_MS);
    const { sendCount, windowStartedAt, lastSentAt } = accountEmailSends;
    const windowOver = lte(windowStartedAt, windowStart);

    // One statement, so simultaneous requests can't both pass. It returns no row when a limit is reached.
    const allowed = await db
      .insert(accountEmailSends)
      .values({ recipientHash: hashRecipient(email), kind, sendCount: 1, windowStartedAt: now, lastSentAt: now })
      .onConflictDoUpdate({
        target: [accountEmailSends.recipientHash, accountEmailSends.kind],
        set: {
          sendCount: sql`CASE WHEN ${windowOver} THEN 1 ELSE ${sendCount} + 1 END`,
          windowStartedAt: sql`CASE WHEN ${windowOver} THEN excluded.window_started_at ELSE ${windowStartedAt} END`,
          lastSentAt: now,
        },
        setWhere: and(
          lte(lastSentAt, new Date(now.getTime() - MIN_GAP_MS)),
          or(windowOver, lt(sendCount, MAX_PER_WINDOW))
        ),
      })
      .returning({ kind: accountEmailSends.kind });

    if (allowed.length === 0) {
      console.warn(`[Email] Skipped a ${kind} email: its recipient has been sent too many`);
      return false;
    }
    await deleteOldCounts(windowStart);
    return true;
  } catch (error) {
    console.error(`[Email] Couldn't check the limit for a ${kind} email, so sending it`, error);
    return true;
  }
}

/** Counts whose last email is older than the window no longer limit anything. */
async function deleteOldCounts(before: Date): Promise<void> {
  try {
    await db.delete(accountEmailSends).where(lt(accountEmailSends.lastSentAt, before));
  } catch (error) {
    console.error("[Email] Couldn't delete old email counts", error);
  }
}
