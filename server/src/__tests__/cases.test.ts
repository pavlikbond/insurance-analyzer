// Cases: creating them, their documents, who can reach them, and staff accounts being for work only.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import multipart from "@fastify/multipart";
import { and, eq } from "drizzle-orm";
import { DeleteObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";

vi.mock("../db/index.js", () => import("./test-db.js"));
const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: sendEmail };
  },
}));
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
vi.mock("../utils/ai-analysis.js", () => ({ runPolicyAnalysis: vi.fn(async () => ({ text: "draft" })) }));

import { db } from "../db/index.js";
import { user, type Role } from "../db/auth-schema.js";
import { calls, cases, documents, humanReviews } from "../db/schema.js";
import { runPolicyAnalysis } from "../utils/ai-analysis.js";
import { adminPeopleRoutes } from "../routes/admin-people.js";
import { adminReviewsRoutes } from "../routes/admin-reviews.js";
import { casesRoutes } from "../routes/cases.js";
import { s3Client } from "../utils/s3.js";
import { stripe } from "../utils/stripe.js";

type Method = "GET" | "POST" | "PUT" | "DELETE";
type Status = (typeof humanReviews.$inferSelect)["status"];
const NO_ID = "00000000-0000-4000-8000-000000000000";

let app: FastifyInstance;
const send = vi.spyOn(s3Client, "send");
const commands = (type: typeof PutObjectCommand | typeof DeleteObjectCommand) =>
  send.mock.calls.map(([command]) => command as unknown).filter((c) => c instanceof type) as { input: { Bucket: string; Key: string } }[];

const call = (method: Method, url: string, as?: string, payload?: object) =>
  app.inject({ method, url, headers: as ? { "x-test-user": as } : {}, ...(payload && { payload }) });

function upload(caseId: string, as?: string, { name = "home.pdf", type = "application/pdf", body = "%PDF-1.4" } = {}) {
  const payload =
    `--b\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n${body}\r\n--b--\r\n`;
  return app.inject({
    method: "POST",
    url: `/api/cases/${caseId}/documents`,
    headers: { "content-type": "multipart/form-data; boundary=b", ...(as && { "x-test-user": as }) },
    payload,
  });
}

const request = {
  coverageStart: "2026-01-01",
  intake: { policyType: "homeowners", state: "OH" },
  contactPhone: "555 010 0100",
  contactConsent: true,
};

async function addDocument(caseId: string, name = "home.pdf") {
  const values = { caseId, fileName: "f", originalFileName: name, s3Key: `documents/${name}`, s3Bucket: "test-bucket", fileSize: 1 };
  return (await db.insert(documents).values(values).returning())[0];
}

async function caseWith(owner: string, status?: Status) {
  const [created] = await db.insert(cases).values({ userId: owner, intakeAnswers: request.intake }).returning();
  const document = await addDocument(created.id);
  const review = status
    ? (await db.insert(humanReviews).values({ caseId: created.id, status, assessment: "Secret until delivered" }).returning())[0]
    : undefined;
  return { id: created.id, document, reviewId: review?.id ?? "" };
}

const view = async (id: string, as = "customer") => (await call("GET", `/api/cases/${id}`, as)).json();
const list = async (as = "customer") => (await call("GET", "/api/cases", as)).json().cases;
const reviewStatus = async (id: string) => (await db.select().from(humanReviews).where(eq(humanReviews.id, id)))[0].status;
const remaining = async (caseId: string) =>
  (await db.select().from(documents).where(and(eq(documents.caseId, caseId), eq(documents.isDeleted, false)))).length;

beforeAll(async () => {
  app = Fastify();
  await app.register(multipart);
  for (const routes of [casesRoutes, adminReviewsRoutes, adminPeopleRoutes]) await app.register(routes);
  app.setErrorHandler((error, _request: FastifyRequest, reply: FastifyReply) => reply.status(500).send(error));
});

beforeEach(async () => {
  send.mockReset().mockImplementation(async () => ({}));
  sendEmail.mockReset().mockResolvedValue({ data: { id: "email" }, error: null });
  await db.delete(user);
  const people: [string, Role][] = [["customer", "customer"], ["other", "customer"], ["reviewer", "reviewer"], ["admin", "admin"]];
  await db.insert(user).values(people.map(([id, role]) => ({ id, name: id, email: `${id}@example.com`, emailVerified: true, role })));
});

describe("requesting a review", () => {
  it("creates a case, stores its document and starts payment", async () => {
    const created = await call("POST", "/api/cases", "customer", request);
    expect(created.statusCode).toBe(201);
    const { id } = created.json();
    expect(await list()).toEqual([]); // nothing to show until it has a document
    expect((await upload(id, "customer", { name: "../my home.pdf" })).statusCode).toBe(201);

    const [{ input }] = commands(PutObjectCommand);
    expect(input.Key).toMatch(/^documents\/customer\/[\w-]{36}\/[\w.-]+$/);
    expect(await view(id)).toMatchObject({ coverageStart: "2026-01-01", coverageEnd: "2027-01-01", canPay: true, intake: { state: "OH" } });

    const create = vi.spyOn(stripe.checkout.sessions, "create").mockResolvedValue({ id: "cs", url: "https://checkout.test/cs" } as never);
    expect((await call("POST", `/api/cases/${id}/checkout`, "customer")).json()).toEqual({ checkoutUrl: "https://checkout.test/cs" });
    const [{ metadata, success_url }] = create.mock.calls[0] as [{ metadata: object; success_url: string }];
    const { review, documents: docs } = await view(id);
    expect(metadata).toMatchObject({ kind: "review", caseId: id, reviewId: review.id });
    expect(success_url).toContain(`/cases/${id}?checkout=success`);
    expect(review.status).toBe("pending");
    expect(docs).toHaveLength(1);
    create.mockRestore();
  });

  it.each([
    ["a date that doesn't exist", { coverageStart: "2026-02-30" }],
    ["no phone number", { contactPhone: "12" }],
    ["no consent", { contactConsent: false }],
    ["an unknown policy type", { intake: { policyType: "boat", state: "OH" } }],
  ])("refuses %s", async (_what, change) => {
    expect((await call("POST", "/api/cases", "customer", { ...request, ...change })).statusCode).toBe(400);
    expect(await db.select().from(cases)).toEqual([]);
  });

  it("lets the answers be changed until the review is paid for", async () => {
    const { id, reviewId } = await caseWith("customer", "pending");
    const change = () => call("PUT", `/api/cases/${id}`, "customer", { ...request, contactPhone: "555 999 9999" });
    expect((await change()).statusCode).toBe(200);
    expect((await view(id)).contactPhone).toBe("555 999 9999");
    await db.update(humanReviews).set({ status: "queued" }).where(eq(humanReviews.id, reviewId));
    expect((await change()).statusCode).toBe(409);
  });

  it("allows only one open review per case, in the database too", async () => {
    const { id } = await caseWith("customer", "queued");
    await expect(db.insert(humanReviews).values({ caseId: id })).rejects.toThrow();
    await db.update(humanReviews).set({ status: "completed" });
    await db.insert(humanReviews).values({ caseId: id });
  });
});

describe("adding documents", () => {
  it.each([
    ["a file that isn't a PDF", { type: "text/plain" }],
    ["a file over 10MB", { body: "x".repeat(10 * 1024 * 1024 + 1) }],
  ])("refuses %s", async (_what, file) => {
    const { id } = (await call("POST", "/api/cases", "customer", request)).json();
    expect((await upload(id, "customer", file)).statusCode).toBe(400);
    expect(send).not.toHaveBeenCalled();
    expect(await remaining(id)).toBe(0);
  });

  it("refuses more than the limit without leaving a file behind, even at the same time", async () => {
    const { id } = (await call("POST", "/api/cases", "customer", request)).json();
    const { MAX_DOCUMENTS } = await import("../utils/cases.js");
    for (let i = 1; i < MAX_DOCUMENTS; i++) await addDocument(id, `${i}.pdf`);
    const results = await Promise.all([upload(id, "customer"), upload(id, "customer")]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect(await remaining(id)).toBe(MAX_DOCUMENTS);
    expect(commands(PutObjectCommand).length - commands(DeleteObjectCommand).length).toBe(1);
  });
});

describe("adding documents after paying", () => {
  const paidAt = new Date(Date.now() - 60 * 60 * 1000);
  const earlier = () => db.update(documents).set({ uploadedAt: new Date(paidAt.getTime() - 1000) });

  it.each(["queued", "in_progress"] as const)("works while the review is %s, and tells staff once per batch", async (status) => {
    const own = await caseWith("customer", status);
    await db.update(humanReviews).set({ paidAt });
    await earlier();
    expect((await view(own.id)).canAddDocuments).toBe(true);
    expect((await upload(own.id, "customer", { name: "declarations.pdf" })).statusCode).toBe(201);
    expect((await upload(own.id, "customer", { name: "endorsement.pdf" })).statusCode).toBe(201);

    const sent = sendEmail.mock.calls.map(([email]) => email as { to: string[]; subject: string; html: string });
    expect(sent.map((e) => e.to[0]).sort()).toEqual(["admin@example.com", "reviewer@example.com"]);
    expect(sent[0].html).toContain(`/admin/reviews/${own.reviewId}`);
    const seen = (await call("GET", `/api/admin/reviews/${own.reviewId}`, "reviewer")).json();
    expect(seen.documents.map((d: { name: string; addedAfterPayment: boolean }) => [d.name, d.addedAfterPayment])).toEqual([
      ["home.pdf", false], ["declarations.pdf", true], ["endorsement.pdf", true],
    ]);
    expect(seen.name).toBe("home.pdf and 2 more");
  });

  it("tells staff again when more is added later", async () => {
    const own = await caseWith("customer", "queued");
    await db.update(humanReviews).set({ paidAt });
    await db.update(documents).set({ uploadedAt: new Date(paidAt.getTime() + 1000) });
    await upload(own.id, "customer");
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it("stays quiet before payment", async () => {
    const own = await caseWith("customer", "pending");
    expect((await upload(own.id, "customer")).statusCode).toBe(201);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it.each(["completed", "cancelled"] as const)("is refused once a paid review is %s", async (status) => {
    const own = await caseWith("customer", status);
    await db.update(humanReviews).set({ paidAt });
    expect((await view(own.id)).canAddDocuments).toBe(false);
    expect((await upload(own.id, "customer")).statusCode).toBe(409);
    expect(send).not.toHaveBeenCalled();
  });

  it("gives the AI draft every document that wasn't deleted", async () => {
    const own = await caseWith("customer", "queued");
    await addDocument(own.id, "second.pdf");
    const gone = await addDocument(own.id, "gone.pdf");
    await db.update(documents).set({ isDeleted: true }).where(eq(documents.id, gone.id));
    expect((await call("POST", `/api/admin/reviews/${own.reviewId}/ai-draft`, "reviewer")).statusCode).toBe(200);
    const [read] = vi.mocked(runPolicyAnalysis).mock.calls.at(-1)!;
    expect(read.map((d) => d.originalFileName)).toEqual(["home.pdf", "second.pdf"]);
  });
});

describe("deleting a document", () => {
  const remove = (c: { id: string; document: { id: string } }, as = "customer") =>
    call("DELETE", `/api/cases/${c.id}/documents/${c.document.id}`, as);

  it("deletes the PDF, and every link to it, but keeps a delivered review", async () => {
    const own = await caseWith("customer", "completed");
    await db.update(humanReviews).set({ paidAt: new Date() });
    const urls = async () => [
      (await view(own.id)).documents.map((d: { url: string }) => d.url),
      (await call("GET", `/api/admin/reviews/${own.reviewId}`, "reviewer")).json().documents.map((d: { url: string }) => d.url),
    ];
    expect(await urls()).toEqual([[expect.stringContaining("home.pdf")], [expect.stringContaining("home.pdf")]]);

    expect((await remove(own)).statusCode).toBe(200);
    expect(commands(DeleteObjectCommand).map((c) => c.input)).toEqual([{ Bucket: "test-bucket", Key: own.document.s3Key }]);
    expect(await urls()).toEqual([[], []]);
    expect((await list())[0]).toMatchObject({ name: "home.pdf", review: { status: "completed" } });
    expect((await call("POST", `/api/admin/reviews/${own.reviewId}/ai-draft`, "reviewer")).statusCode).toBe(400);
    expect((await remove(own)).statusCode).toBe(404);
  });

  it.each(["queued", "in_progress"] as const)("is refused while a paid review is %s", async (status) => {
    const own = await caseWith("customer", status);
    expect((await remove(own)).statusCode).toBe(409);
    expect(send).not.toHaveBeenCalled();
    expect(await remaining(own.id)).toBe(1);
    expect(await reviewStatus(own.reviewId)).toBe(status);
  });

  it("cancels an unpaid review with the last document, which then can't be paid for", async () => {
    const own = await caseWith("customer", "pending");
    const second = await addDocument(own.id, "second.pdf");
    expect((await remove(own)).statusCode).toBe(200);
    expect(await reviewStatus(own.reviewId)).toBe("pending");
    expect((await remove({ id: own.id, document: second })).statusCode).toBe(200);
    expect(await reviewStatus(own.reviewId)).toBe("cancelled");
    expect((await call("POST", `/api/cases/${own.id}/checkout`, "customer")).statusCode).toBe(400);
    expect(await list()).toEqual([]);
  });

  it("changes nothing if storage fails, so it can be tried again", async () => {
    const own = await caseWith("customer", "pending");
    send.mockImplementationOnce(async () => Promise.reject(new Error("S3 is down")));
    expect((await remove(own)).statusCode).toBe(500);
    expect(await remaining(own.id)).toBe(1);
    expect(await reviewStatus(own.reviewId)).toBe("pending");
    expect((await remove(own)).statusCode).toBe(200);
  });

  it("can't reach a document through another case", async () => {
    const own = await caseWith("customer");
    const theirs = await caseWith("other");
    expect((await remove({ id: own.id, document: theirs.document })).statusCode).toBe(404);
    expect(await remaining(theirs.id)).toBe(1);
  });
});

describe("who can reach a case", () => {
  const ROUTES: [Method, string, object?][] = [
    ["GET", ""],
    ["PUT", "", request],
    ["POST", "/checkout"],
    ["POST", "/call-checkout"],
    ["POST", "/sync"],
  ];

  it("hides cases from other customers, and asks visitors to sign in", async () => {
    const own = await caseWith("customer", "completed");
    for (const [method, path, body] of ROUTES) {
      expect((await call(method, `/api/cases/${own.id}${path}`, "other", body)).statusCode).toBe(404);
      expect((await call(method, `/api/cases/${own.id}${path}`, undefined, body)).statusCode).toBe(401);
    }
    const document = `/api/cases/${own.id}/documents/${own.document.id}`;
    expect((await call("DELETE", document, "other")).statusCode).toBe(404);
    expect((await call("DELETE", document)).statusCode).toBe(401);
    expect((await upload(own.id, "other")).statusCode).toBe(404);
    expect((await upload(own.id)).statusCode).toBe(401);
    expect((await call("GET", `/api/reviews/${own.reviewId}`, "other")).statusCode).toBe(404);
    expect(await list("other")).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  it("finds the case behind an old review link", async () => {
    const own = await caseWith("customer", "completed");
    expect((await call("GET", `/api/reviews/${own.reviewId}`, "customer")).json()).toEqual({ caseId: own.id });
    for (const id of [NO_ID, "nonsense"]) expect((await call("GET", `/api/reviews/${id}`, "customer")).statusCode).toBe(404);
  });

  it("shows customers no unfinished text, AI draft or internal notes", async () => {
    const own = await caseWith("customer", "in_progress");
    await db.update(humanReviews).set({ aiDraft: "Robot text", reviewerNotes: "Private note", assessmentDraft: "Draft edit" });
    await db.update(humanReviews).set({ dueAt: new Date() });
    expect(await view(own.id)).not.toHaveProperty("review.dueAt"); // a target for reviewers, not a promise
    const bodies = async () => JSON.stringify([await view(own.id), await list()]);
    expect(await bodies()).not.toMatch(/Secret until delivered|Robot text|Private note|Draft edit/);
    await db.update(humanReviews).set({ status: "completed" });
    expect((await view(own.id)).review.assessment).toBe("Secret until delivered");
    expect(await bodies()).not.toMatch(/Robot text|Private note|Draft edit/);
  });

  it("shows staff the case, and which ones have a paid call", async () => {
    const own = await caseWith("customer", "completed");
    await caseWith("other", "queued");
    await db.insert(calls).values({ caseId: own.id, status: "paid" });
    const { reviews } = (await call("GET", "/api/admin/reviews", "reviewer")).json();
    const paid = Object.fromEntries(reviews.map((r: { customerName: string; call?: object }) => [r.customerName, !!r.call]));
    expect(paid).toEqual({ customer: true, other: false });
    expect((await call("GET", `/api/admin/reviews/${own.reviewId}`, "reviewer")).json()).toMatchObject({ name: "home.pdf", call: { attempts: [] } });
  });
});

describe("staff accounts are for work only", () => {
  it.each(["reviewer", "admin"] as const)("refuses new cases, uploads and payments from a %s", async (role) => {
    const unpaid = await caseWith("customer", "pending");
    const delivered = await caseWith("customer", "completed");
    await db.update(user).set({ role }).where(eq(user.id, "customer"));
    const everything = async () => [await db.select().from(cases), await db.select().from(documents), await db.select().from(humanReviews), await db.select().from(calls)];
    const before = await everything();
    for (const res of [
      await call("POST", "/api/cases", "customer", request),
      await call("PUT", `/api/cases/${unpaid.id}`, "customer", request),
      await upload(unpaid.id, "customer"),
      await call("POST", `/api/cases/${unpaid.id}/checkout`, "customer"),
      await call("POST", `/api/cases/${delivered.id}/call-checkout`, "customer"),
    ]) {
      expect(res.statusCode).toBe(403);
      expect(res.json().error).toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("Staff accounts") });
    }
    expect(await everything()).toEqual(before);
    expect(send).not.toHaveBeenCalled();
    // Their own data is kept, and still theirs to see
    expect((await call("GET", `/api/cases/${delivered.id}`, "customer")).statusCode).toBe(200);
  });

  it("tells admins which accounts have cases of their own", async () => {
    await caseWith("customer");
    const deleted = await caseWith("other");
    await db.update(documents).set({ isDeleted: true }).where(eq(documents.caseId, deleted.id));
    const { people } = (await call("GET", "/api/admin/people", "admin")).json();
    expect(Object.fromEntries(people.map((p: { id: string; hasOwnData: boolean }) => [p.id, p.hasOwnData]))).toEqual({
      customer: true, other: false, reviewer: false, admin: false,
    });
  });
});
