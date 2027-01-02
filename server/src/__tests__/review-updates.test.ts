// Editing a review after delivery: drafts, publishing, versions and the backfill of earlier deliveries.
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";

vi.mock("../db/index.js", () => import("./test-db.js"));
type Email = { to: string[]; subject: string; html: string };
const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: sendEmail };
  },
}));

import { db } from "../db/index.js";
import { user, type Role } from "../db/auth-schema.js";
import { cases, humanReviews, reviewVersions } from "../db/schema.js";
import { registerRoutes } from "../routes/index.js";

type Session = { cookie: string; id: string };

let app: FastifyInstance;
let admin: Session;
let reviewer: Session;
let customer: Session;
let caseId: string;
let reviewId: string;

const call = (method: "GET" | "POST" | "PATCH", url: string, as: Session, payload?: object) =>
  app.inject({
    method,
    url,
    headers: { origin: "http://localhost:5173", cookie: as.cookie },
    ...(payload && { payload }),
  });

async function signUp(name: string, role: Role = "customer"): Promise<Session> {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/sign-up/email",
    headers: { origin: "http://localhost:5173" },
    payload: { email: `${name}@example.com`, password: "correct-horse", name },
  });
  const id = res.json().user.id as string;
  await db.update(user).set({ role, emailVerified: true }).where(eq(user.id, id));
  const signedIn = await app.inject({
    method: "POST",
    url: "/api/auth/sign-in/email",
    headers: { origin: "http://localhost:5173" },
    payload: { email: `${name}@example.com`, password: "correct-horse" },
  });
  return { id, cookie: signedIn.cookies.map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join("; ") };
}

const save = (body: object) => call("PATCH", `/api/admin/reviews/${reviewId}`, reviewer, body);
const deliver = () => call("POST", `/api/admin/reviews/${reviewId}/deliver`, reviewer);
const publish = (assessment: string, notify?: boolean, as = reviewer) =>
  call("POST", `/api/admin/reviews/${reviewId}/publish`, as, { assessment, notify });
const adminView = async () => (await call("GET", `/api/admin/reviews/${reviewId}`, reviewer)).json();
const customerView = async () => (await call("GET", `/api/cases/${caseId}`, customer)).json().review;
const row = async () => (await db.select().from(humanReviews).where(eq(humanReviews.id, reviewId)))[0];
const versions = () => db.select().from(reviewVersions).orderBy(reviewVersions.version);
const emails = () => sendEmail.mock.calls.map(([email]) => email as Email);

beforeAll(async () => {
  app = Fastify();
  await registerRoutes(app);
});

beforeEach(async () => {
  sendEmail.mockReset().mockResolvedValue({ data: { id: "email" }, error: null });
  await db.delete(user);
  admin = await signUp("admin", "admin");
  reviewer = await signUp("reviewer", "reviewer");
  customer = await signUp("customer");
  sendEmail.mockClear(); // the confirmation emails
  [{ id: caseId }] = await db.insert(cases).values({ userId: customer.id }).returning();
  [{ id: reviewId }] = await db.insert(humanReviews).values({ caseId, status: "queued" }).returning();
});

describe("a delivered review", () => {
  beforeEach(async () => {
    await save({ assessment: "First text" });
    expect((await deliver()).statusCode).toBe(200);
    sendEmail.mockClear();
  });

  it("records the delivery as version 1", async () => {
    expect(await versions()).toMatchObject([{ version: 1, assessment: "First text", publishedBy: reviewer.id }]);
    expect((await customerView()).assessmentUpdatedAt).toBeUndefined();
  });

  it("keeps saved edits from the customer until they are published", async () => {
    // The same request an old page sends
    expect((await save({ assessment: "Draft text", reviewerNotes: "private" })).statusCode).toBe(200);
    const view = await customerView();
    expect(view.assessment).toBe("First text");
    expect(view.assessmentUpdatedAt).toBeUndefined();
    expect(JSON.stringify(view)).not.toMatch(/Draft text|private/);
    expect((await call("GET", "/api/cases", customer)).body).not.toContain("Draft text");
    expect(await adminView()).toMatchObject({ assessment: "Draft text", publishedAssessment: "First text" });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(await versions()).toHaveLength(1);

    await save({ assessment: "First text" });
    expect((await row()).assessmentDraft).toBeNull();
  });

  it("publishes an update with a date and one email, and keeps earlier versions", async () => {
    await save({ assessment: "Second text", reviewerNotes: "private" });
    expect((await publish("Second text")).statusCode).toBe(200);

    const view = await customerView();
    expect(view.assessment).toBe("Second text");
    expect(view.assessmentUpdatedAt).toBeDefined();
    expect(JSON.stringify(view)).not.toContain("private");
    expect(emails().map((e) => e.to)).toEqual([["customer@example.com"]]);
    expect(emails()[0].subject).toContain("updated");
    expect((await row()).assessmentDraft).toBeNull();

    const { versions: history } = await adminView();
    expect(history).toMatchObject([
      { version: 2, assessment: "Second text", publishedBy: "reviewer" },
      { version: 1, assessment: "First text", publishedBy: "reviewer" },
    ]);
    // Internal notes stay editable afterwards
    expect((await save({ reviewerNotes: "later" })).statusCode).toBe(200);
  });

  it("can publish without emailing", async () => {
    expect((await publish("Typo fixed", false, admin)).statusCode).toBe(200);
    expect((await customerView()).assessment).toBe("Typo fixed");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it.each(["", "  \n\t "])("refuses to publish an empty review (%j)", async (empty) => {
    await save({ assessment: empty });
    expect((await publish(empty)).statusCode).toBe(400);
    expect((await customerView()).assessment).toBe("First text");
    expect(await versions()).toHaveLength(1);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("publishes once when the request is repeated or doubled", async () => {
    const results = await Promise.all([publish("Second text"), publish("Second text")]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect((await publish("Second text")).statusCode).toBe(409);
    expect(await versions()).toHaveLength(2);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("keeps text that the old release saved without a version", async () => {
    await db.delete(reviewVersions);
    await db.update(humanReviews).set({ assessment: "Edited by the old release" });
    expect((await publish("New text")).statusCode).toBe(200);
    expect(await versions()).toMatchObject([
      { version: 1, assessment: "Edited by the old release", publishedBy: null },
      { version: 2, assessment: "New text" },
    ]);
  });

  it("is refused for customers", async () => {
    expect((await publish("Mine now", true, customer)).statusCode).toBe(403);
  });
});

it.each(["pending", "queued", "in_progress", "cancelled"] as const)("can't publish an update to a %s review", async (status) => {
  await db.update(humanReviews).set({ status, assessment: "Work in progress" });
  expect((await publish("Text")).statusCode).toBe(400);
  expect((await customerView()).assessment).toBeUndefined();
  expect(await versions()).toEqual([]);
});

it("sends one email when delivery is doubled", async () => {
  await save({ assessment: "Text" });
  const results = await Promise.all([deliver(), deliver()]);
  expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  expect(await versions()).toHaveLength(1);
  expect(sendEmail).toHaveBeenCalledTimes(1);
});

it("migrates reviews that were already delivered into version 1", async () => {
  const client = new PGlite();
  const run = async (name: string) => {
    const sql = readFileSync(new URL(`../db/migrations/${name}.sql`, import.meta.url), "utf8");
    for (const statement of sql.split("--> statement-breakpoint")) await client.exec(statement);
  };
  await run("0000_baseline");
  await client.exec(`
    insert into "user" (id, name, email) values ('u', 'u', 'u@example.com');
    insert into human_reviews (user_id, status, assessment, completed_at) values
      ('u', 'completed', 'Delivered text', '2026-01-02 03:04:05'),
      ('u', 'completed', '  ', now()),
      ('u', 'in_progress', 'Not delivered', null);
  `);
  await run("0001_review_versions");
  const { rows } = await client.query("select version, assessment, published_by, published_at::text from review_versions");
  expect(rows).toEqual([{ version: 1, assessment: "Delivered text", published_by: null, published_at: "2026-01-02 03:04:05" }]);
});

it("shows the email of a publisher without a name", async () => {
  await db.update(user).set({ name: "" }).where(eq(user.id, reviewer.id));
  await save({ assessment: "Text" });
  expect((await deliver()).statusCode).toBe(200);
  expect((await adminView()).versions).toMatchObject([{ publishedBy: "reviewer@example.com" }]);
});
