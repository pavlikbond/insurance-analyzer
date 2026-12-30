import { asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import { user } from "../db/auth-schema.js";
import { cases, documents, humanReviews, type Document } from "../db/schema.js";
import type { Transaction } from "./roles.js";

/** How many files a case can hold, not counting deleted ones. */
export const MAX_DOCUMENTS = 10;

/** Whether documents can still be added: not once the review is delivered, or was paid for and refunded. */
export function takesDocuments(review: Pick<typeof humanReviews.$inferSelect, "status" | "paidAt"> | undefined): boolean {
  if (!review) return true;
  return review.status === "cancelled" ? !review.paidAt : review.status !== "completed";
}

/** Documents of each case, oldest first, including deleted ones. */
export async function documentsByCase(caseIds: string[]): Promise<Map<string, Document[]>> {
  const byCase = new Map<string, Document[]>(caseIds.map((id) => [id, []]));
  if (caseIds.length === 0) return byCase;
  const rows = await db
    .select()
    .from(documents)
    .where(inArray(documents.caseId, caseIds))
    .orderBy(asc(documents.uploadedAt), asc(documents.id));
  for (const row of rows) byCase.get(row.caseId)!.push(row);
  return byCase;
}

/** What people see a case called: its first document. Keeps the name after every document is deleted. */
export function caseName(all: Pick<Document, "originalFileName" | "isDeleted">[]): string {
  const current = all.filter((d) => !d.isDeleted);
  const [first, ...others] = current.length ? current : all;
  if (!first) return "Your policy";
  return others.length ? `${first.originalFileName} and ${others.length} more` : first.originalFileName;
}

export interface CaseContact {
  caseId: string;
  userId: string;
  policyName: string;
  customerName: string;
  customerEmail: string;
  contactPhone: string | null;
}

/** What emails about a case need. */
export async function getCaseContact(caseId: string): Promise<CaseContact | undefined> {
  const [row] = await db
    .select({ userId: cases.userId, customerName: user.name, customerEmail: user.email, contactPhone: cases.contactPhone })
    .from(cases)
    .innerJoin(user, eq(cases.userId, user.id))
    .where(eq(cases.id, caseId))
    .limit(1);
  if (!row) return undefined;
  const docs = (await documentsByCase([caseId])).get(caseId)!;
  return { caseId, policyName: caseName(docs), ...row };
}

/** The newest review of a case: the one its pages are about. */
export async function latestReview(caseId: string, tx: Transaction | typeof db = db) {
  const [review] = await tx
    .select()
    .from(humanReviews)
    .where(eq(humanReviews.caseId, caseId))
    .orderBy(desc(humanReviews.createdAt))
    .limit(1);
  return review;
}
