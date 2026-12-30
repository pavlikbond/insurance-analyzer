import { createHash, randomBytes, randomUUID } from "node:crypto";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { and, eq, gt } from "drizzle-orm";
import { appConfig } from "../config/index.js";
import { verification } from "../db/auth-schema.js";
import { db } from "../db/index.js";

// The URL behind the link expires after 24 hours by itself. Keeping it longer means a late visitor is still told so,
// and still returns to the page they came from.
const KEEP_FOR_MS = 7 * 24 * 60 * 60 * 1000;

// Different inputs, so the stored hash can't be used as the encryption key
const identifierOf = (id: string) => `confirm-email:${createHash("sha256").update(`lookup:${id}`).digest("hex")}`;
const keyOf = (id: string) => `encrypt:${id}`;

/**
 * Swaps better-auth's long confirmation URL for a short link. The URL holds a token, and sometimes an invitation, so
 * it is stored encrypted with the link's id, of which the database only has a hash.
 */
export async function shortenConfirmationUrl(url: string): Promise<string> {
  try {
    const id = randomBytes(16).toString("base64url");
    await db.insert(verification).values({
      id: randomUUID(),
      identifier: identifierOf(id),
      value: await symmetricEncrypt({ key: keyOf(id), data: url }),
      expiresAt: new Date(Date.now() + KEEP_FOR_MS),
    });
    return `${new URL(url).origin}/api/confirm/${id}`;
  } catch (error) {
    console.error("[Auth] Couldn't shorten a confirmation link, sending the long one", error);
    return url;
  }
}

/** Where a short link leads: the URL stored for it, or the sign-in page with an error. Never one from the request. */
export async function resolveConfirmationLink(id: string): Promise<string> {
  const [row] = await db
    .select({ value: verification.value })
    .from(verification)
    .where(and(eq(verification.identifier, identifierOf(id)), gt(verification.expiresAt, new Date())));
  if (!row) return `${appConfig.frontendOrigin}/signin?confirmed=1&error=INVALID_TOKEN`;
  return symmetricDecrypt({ key: keyOf(id), data: row.value });
}
