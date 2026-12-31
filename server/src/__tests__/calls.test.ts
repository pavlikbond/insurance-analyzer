// Paid calls: claiming, scheduling and logging them, and what the customer gets to see.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";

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
import { callAttempts, calls, cases, documents, humanReviews } from "../db/schema.js";
import { adminCallsRoutes } from "../routes/admin-calls.js";
import { adminReviewsRoutes } from "../routes/admin-reviews.js";
import { casesRoutes } from "../routes/cases.js";

const SOON = new Date(Date.now() + 86_400_000).toISOString();
const LATER = new Date(Date.now() + 2 * 86_400_000).toISOString();
const EARLIER = new Date(Date.now() - 3_600_000).toISOString();
const talked = { outcome: "talked", madeAt: EARLIER, durationMinutes: 25, notes: "Explained the flood exclusion" };
const noAnswer = { outcome: "no_answer", madeAt: EARLIER, leftMessage: true, notes: "Voicemail was full of static" };

let app: FastifyInstance;
let caseId: string, reviewId: string, callId: string;

const send = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, as: string, payload?: object) =>
  app.inject({ method, url, headers: { "x-test-user": as }, ...(payload && { payload }) });
/** The status of an action on the call. */
const act = async (method: "POST" | "PATCH" | "DELETE", path: string, as: string, payload?: object) =>
  (await send(method, `/api/admin/calls/${callId}${path}`, as, payload)).statusCode;
const claim = (as: string) => act("POST", "/claim", as);
const unclaim = (as: string) => act("POST", "/unclaim", as);
const schedule = (as: string, scheduledAt: string | null) => act("PATCH", "", as, { scheduledAt });
const log = (as: string, attempt: object) => act("POST", "/attempts", as, attempt);

const staffView = async () => (await send("GET", `/api/admin/reviews/${reviewId}`, "ann")).json().call;
const customerView = async () => (await send("GET", `/api/cases/${caseId}`, "customer")).json().call;

beforeAll(async () => {
  app = Fastify();
  for (const routes of [casesRoutes, adminReviewsRoutes, adminCallsRoutes]) await app.register(routes);
});

beforeEach(async () => {
  await db.delete(user);
  const people: [string, Role][] = [["customer", "customer"], ["ann", "reviewer"], ["bob", "reviewer"], ["admin", "admin"]];
  await db.insert(user).values(people.map(([id, role]) => ({ id, name: `${id} name`, email: `${id}@example.com`, emailVerified: true, role })));
  [{ id: caseId }] = await db.insert(cases).values({ userId: "customer" }).returning();
  await db.insert(documents).values({ caseId, fileName: "f", originalFileName: "home.pdf", s3Key: "k", s3Bucket: "test-bucket", fileSize: 1 });
  [{ id: reviewId }] = await db.insert(humanReviews).values({ caseId, status: "completed", assessment: "Text" }).returning();
  [{ id: callId }] = await db.insert(calls).values({ caseId, status: "paid" }).returning();
});

describe("claiming", () => {
  it("lets one reviewer claim the call", async () => {
    expect(await claim("ann")).toBe(200);
    expect(await claim("ann")).toBe(200); // a double click
    expect(await claim("bob")).toBe(409);
    expect((await staffView()).claimedBy).toEqual({ id: "ann", name: "ann name" });
  });

  it("removes the scheduled time when unclaimed", async () => {
    await claim("ann");
    await schedule("ann", SOON);
    expect(await unclaim("bob")).toBe(409);
    expect(await unclaim("ann")).toBe(200);
    expect(await staffView()).toEqual({ id: callId, attempts: [] });
    expect(await customerView()).toEqual({});
    expect(await claim("bob")).toBe(200);
  });

  it("lets an admin step in for someone else", async () => {
    await claim("ann");
    expect(await schedule("admin", SOON)).toBe(200);
    expect(await unclaim("admin")).toBe(200);
  });

  it.each(["pending", "refunded"] as const)("refuses a %s call", async (status) => {
    await db.update(calls).set({ status, claimedBy: "ann" });
    for (const result of [await claim("ann"), await unclaim("ann"), await schedule("ann", SOON), await log("ann", talked)]) {
      expect(result).toBe(409);
    }
  });
});

describe("scheduling", () => {
  it("shows the customer the time, and lets it be changed and removed", async () => {
    expect(await schedule("ann", SOON)).toBe(409); // not claimed
    expect(await schedule("admin", SOON)).toBe(409);
    await claim("ann");
    expect(await schedule("bob", SOON)).toBe(409);
    expect(await schedule("ann", SOON)).toBe(200);
    expect(await customerView()).toEqual({ scheduledAt: SOON });
    expect(await schedule("ann", LATER)).toBe(200);
    expect(await customerView()).toEqual({ scheduledAt: LATER });
    expect((await staffView()).scheduledAt).toBe(LATER);
    expect(await schedule("ann", null)).toBe(200);
    expect(await customerView()).toEqual({});
  });

  it("refuses a time that is in the past or isn't one", async () => {
    await claim("ann");
    for (const time of [EARLIER, "tomorrow", ""]) expect(await schedule("ann", time)).toBe(400);
    expect(await act("PATCH", "", "ann", {})).toBe(400);
  });
});

describe("logging", () => {
  it("keeps every attempt, and completes the call once they talked", async () => {
    expect(await log("ann", noAnswer)).toBe(409); // not claimed
    await claim("ann");
    expect(await log("bob", noAnswer)).toBe(409);
    expect(await log("ann", noAnswer)).toBe(200);
    expect(await staffView()).not.toHaveProperty("completedAt");

    expect(await log("ann", { ...talked, madeAt: new Date().toISOString() })).toBe(200);
    const call = await staffView();
    expect(call.completedAt).toBeDefined();
    expect(call.attempts).toMatchObject([
      { outcome: "talked", durationMinutes: 25, notes: talked.notes, leftMessage: false, madeBy: "ann name" },
      { outcome: "no_answer", leftMessage: true, notes: noAnswer.notes },
    ]);
    const { reviews } = (await send("GET", "/api/admin/reviews", "bob")).json();
    expect(reviews[0].call).toMatchObject({ completedAt: call.completedAt, claimedBy: { id: "ann" } });

    // Nothing more to do with a completed call
    for (const result of [await log("ann", talked), await schedule("ann", SOON), await unclaim("ann")]) expect(result).toBe(409);
  });

  it("needs a duration and notes for a completed call, and no future time", async () => {
    await claim("ann");
    const bad = [
      { durationMinutes: undefined }, { durationMinutes: 0 }, { durationMinutes: 2.5 }, { notes: "  " }, { madeAt: SOON }, { outcome: "pending" },
    ];
    for (const change of bad) expect(await log("ann", { ...talked, ...change })).toBe(400);
    expect(await log("ann", { ...noAnswer, leftMessage: undefined })).toBe(400);
    expect(await db.select().from(callAttempts)).toEqual([]);
  });

  it("can be corrected, also after the call is completed", async () => {
    await claim("ann");
    await log("ann", talked);
    const [{ id }] = await db.select().from(callAttempts);
    const edit = { ...talked, durationMinutes: 40, notes: "Better notes" };
    expect(await act("PATCH", `/attempts/${id}`, "bob", edit)).toBe(409);
    expect(await act("PATCH", `/attempts/${id}`, "ann", { ...edit, notes: "" })).toBe(400);
    expect(await act("PATCH", `/attempts/${id}`, "ann", edit)).toBe(200);
    expect((await staffView()).attempts).toMatchObject([{ durationMinutes: 40, notes: "Better notes" }]);

    expect(await act("DELETE", `/attempts/${id}`, "bob")).toBe(409);
    expect(await act("DELETE", `/attempts/${id}`, "ann")).toBe(200);
    expect(await staffView()).not.toHaveProperty("completedAt");
  });

  it("doesn't reach an attempt through another call", async () => {
    await claim("ann");
    await log("ann", noAnswer);
    const [{ id }] = await db.select().from(callAttempts);
    [{ id: callId }] = await db.insert(calls).values({ caseId, status: "paid", claimedBy: "bob" }).returning();
    expect(await act("PATCH", `/attempts/${id}`, "bob", noAnswer)).toBe(404);
    expect(await act("DELETE", `/attempts/${id}`, "bob")).toBe(404);
  });
});

it("never shows customers who made the call, the attempts or the notes", async () => {
  await claim("ann");
  await schedule("ann", SOON);
  await log("ann", noAnswer);
  await log("ann", talked);
  const bodies = [await send("GET", `/api/cases/${caseId}`, "customer"), await send("GET", "/api/cases", "customer")].map((r) => r.body);
  for (const body of bodies) {
    expect(JSON.parse(body).call ?? JSON.parse(body).cases[0].call).toEqual({ scheduledAt: SOON, completedAt: EARLIER });
    expect(body).not.toMatch(/ann|static|flood|attempts|no_answer/);
  }
});

it("keeps the log of someone whose account is deleted", async () => {
  await claim("ann");
  await log("ann", talked);
  await db.delete(user).where(eq(user.id, "ann"));
  expect((await send("GET", `/api/admin/reviews/${reviewId}`, "bob")).json().call).toMatchObject({ attempts: [{ notes: talked.notes }] });
});
