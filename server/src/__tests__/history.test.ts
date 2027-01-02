// The admin's review history, and the extra case details on the staff review page.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";

vi.mock("../db/index.js", () => import("./test-db.js"));
// Signed in as whoever the header names. The roles are still checked by the real middleware.
vi.mock("../utils/auth.js", async () => {
  const { db } = await import("./test-db.js");
  const { user } = await import("../db/auth-schema.js");
  const { eq } = await import("drizzle-orm");
  return {
    auth: {
      api: {
        getSession: async ({ headers }: { headers: Record<string, string> }) => {
          const [found] = await db.select().from(user).where(eq(user.id, headers["x-test-user"] ?? ""));
          return found ? { user: found, session: { id: "s" } } : null;
        },
      },
    },
  };
});

import { db } from "../db/index.js";
import { user, type Role } from "../db/auth-schema.js";
import { cases, documents, humanReviews, payments, reviewVersions } from "../db/schema.js";
import { adminReviewsRoutes } from "../routes/admin-reviews.js";

const day = (n: number) => new Date(Date.UTC(2026, 0, n));

let app: FastifyInstance;
let caseId: string, cancelledId: string, deliveredId: string;

const get = async (url: string, as = "admin") =>
  (await app.inject({ method: "GET", url, headers: { "x-test-user": as } })).json();
const history = async () => (await get("/api/admin/history")).reviews;

beforeAll(async () => {
  app = Fastify();
  await app.register(adminReviewsRoutes);
});

beforeEach(async () => {
  await db.delete(user);
  const people: [string, Role][] = [["customer", "customer"], ["ann", "reviewer"], ["bob", "reviewer"], ["admin", "admin"]];
  await db.insert(user).values(people.map(([id, role]) => ({ id, name: `${id} name`, email: `${id}@example.com`, emailVerified: true, role })));
  [{ id: caseId }] = await db.insert(cases).values({ userId: "customer" }).returning();
  const file = { caseId, fileName: "f", s3Key: "k", s3Bucket: "test-bucket", fileSize: 1 };
  await db.insert(documents).values([
    { ...file, originalFileName: "home.pdf", uploadedAt: day(1) },
    { ...file, originalFileName: "old.pdf", uploadedAt: day(2), isDeleted: true },
  ]);
  [{ id: cancelledId }] = await db.insert(humanReviews).values({ caseId, status: "cancelled", paidAt: day(3) }).returning();
  [{ id: deliveredId }] = await db
    .insert(humanReviews)
    .values({ caseId, status: "completed", assessment: "Second text", paidAt: day(5), completedAt: day(6) })
    .returning();
  await db.insert(reviewVersions).values([
    { humanReviewId: deliveredId, version: 1, assessment: "First text", publishedBy: "ann" },
    { humanReviewId: deliveredId, version: 2, assessment: "Second text", publishedBy: "bob" },
  ]);
  await db.insert(payments).values({ userId: "customer", caseId, humanReviewId: deliveredId, stripePaymentIntentId: "pi_1", amount: 25000, status: "succeeded", type: "human_review" });
});

describe("history", () => {
  it("lists paid reviews, latest paid first, with whoever delivered each one", async () => {
    const rows = await history();
    expect(rows.map((r: { id: string }) => r.id)).toEqual([deliveredId, cancelledId]);
    expect(rows[0]).toMatchObject({
      reviewer: { id: "ann", name: "ann name" },
      customerEmail: "customer@example.com",
      name: "home.pdf",
      fileNames: ["home.pdf", "old.pdf"],
    });
    expect(rows[1].reviewer).toBeUndefined();
  });

  it("leaves out unpaid reviews, including ones cancelled before payment", async () => {
    await db.insert(humanReviews).values([{ caseId, status: "cancelled" }, { caseId, status: "pending" }]);
    expect(await history()).toHaveLength(2);
  });

  it("has no reviewer when the publisher wasn't recorded", async () => {
    await db.update(reviewVersions).set({ publishedBy: null });
    expect((await history())[0].reviewer).toBeUndefined();
  });
});

describe("the review page", () => {
  it("has the case's deleted files, other reviews and, for admins, payments", async () => {
    const seen = await get(`/api/admin/reviews/${deliveredId}`);
    expect(seen.deletedDocuments).toMatchObject([{ name: "old.pdf" }]);
    expect(seen.documents).toMatchObject([{ name: "home.pdf" }]);
    expect(seen.otherReviews).toMatchObject([{ id: cancelledId, status: "cancelled" }]);
    expect(seen.payments).toMatchObject([{ amountCents: 25000, status: "succeeded", type: "human_review" }]);
    expect((await get(`/api/admin/reviews/${deliveredId}`, "ann")).payments).toBeUndefined();
  });
});
