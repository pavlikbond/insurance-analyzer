// How many account emails one address can be sent, against the real better-auth handler. Every request comes from its own
// IP address, so none of these are stopped by the limits per IP.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";

vi.mock("../db/index.js", () => import("./test-db.js"));
const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: sendEmail };
  },
}));

import { db } from "../db/index.js";
import { accountEmailSends, user } from "../db/auth-schema.js";
import { authRoutes } from "../routes/auth.js";
import { allowAccountEmail } from "../utils/email-limits.js";

const ORIGIN = "http://localhost:5173";
const EMAIL = "someone@example.com";
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const CONFIRM = "Confirm your email for Vetted Coverage";
const EXISTING = "You already have an account - Vetted Coverage";
const RESET = "Reset Your Password - Vetted Coverage";

let app: FastifyInstance;
let ip = 0;

const post = (url: string, payload: object) =>
  app.inject({ method: "POST", url: `/api/auth${url}`, payload, headers: { origin: ORIGIN }, remoteAddress: `10.1.${++ip >> 8}.${ip & 255}` });
const signUp = (email = EMAIL) => post("/sign-up/email", { email, password: "correct horse", name: "" });
const resend = (email = EMAIL) => post("/send-verification-email", { email });
const reset = (email = EMAIL) => post("/request-password-reset", { email });

/** The subjects of the emails sent since the last call. */
const sent = () => sendEmail.mock.calls.splice(0).map(([email]) => email.subject);
const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);

beforeAll(async () => {
  app = Fastify();
  await app.register(authRoutes);
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  sendEmail.mockReset().mockResolvedValue({ data: { id: "email" }, error: null });
  for (const method of ["log", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  await db.delete(accountEmailSends);
  await db.delete(user);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("account emails to one address", () => {
  it("are sent once a minute, whichever IP asks and however the address is written", async () => {
    await signUp();
    expect(sent()).toEqual([CONFIRM]);
    await resend();
    await resend("SomeOne@Example.com");
    wait(MINUTE - 1000);
    await resend();
    expect(sent()).toEqual([]);
    wait(1000);
    await resend("SOMEONE@example.com");
    expect(sent()).toEqual([CONFIRM]);
  });

  it("stop at 10 in 24 hours, and start again after that", async () => {
    await signUp();
    for (let i = 0; i < 14; i++) {
      wait(MINUTE);
      await resend();
    }
    expect(sent()).toHaveLength(10);
    wait(DAY - 15 * MINUTE);
    await resend();
    expect(sent()).toEqual([]);
    wait(MINUTE);
    await resend();
    wait(MINUTE);
    await resend();
    expect(sent()).toEqual([CONFIRM, CONFIRM]);
  });

  it("are counted separately for each kind and each address", async () => {
    await signUp();
    await signUp();
    await signUp();
    await reset();
    await reset();
    await signUp("other@example.com");
    expect(sent()).toEqual([CONFIRM, EXISTING, RESET, CONFIRM]);
  });

  it("get the same response when skipped", async () => {
    await signUp();
    const user = (body: { user: object }) => Object.keys(body.user).sort();
    const requests = [
      { send: resend, body: (json: object) => json },
      { send: reset, body: (json: object) => json },
      { send: signUp, body: user as (json: object) => object },
    ];
    await db.delete(accountEmailSends);
    for (const { send, body } of requests) {
      sent();
      const first = await send();
      expect(sent()).toHaveLength(1);
      const skipped = await send();
      expect(sent()).toEqual([]);
      const unknown = await send(`unknown-${ip}@example.com`);
      for (const res of [skipped, unknown]) {
        expect(res.statusCode).toBe(200);
        expect(body(res.json())).toEqual(body(first.json()));
        expect(Object.keys(res.headers).sort()).toEqual(Object.keys(first.headers).sort());
      }
    }
  });
});

describe("the limit itself", () => {
  it("lets one of many simultaneous requests through", async () => {
    for (let round = 0; round < 3; round++) {
      const results = await Promise.all(Array.from({ length: 10 }, () => allowAccountEmail("confirmation", EMAIL)));
      expect(results.filter(Boolean)).toHaveLength(1);
      wait(MINUTE);
    }
  });

  it("stores and logs no address, and deletes old counts", async () => {
    await allowAccountEmail("confirmation", EMAIL);
    await allowAccountEmail("confirmation", EMAIL);
    expect(JSON.stringify(await db.select().from(accountEmailSends))).not.toContain("someone");
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("someone");

    wait(DAY + 1);
    await allowAccountEmail("password-reset", "other@example.com");
    expect(await db.select().from(accountEmailSends)).toMatchObject([{ kind: "password-reset" }]);
  });

  it("sends the email when the check fails", async () => {
    vi.spyOn(db, "insert").mockImplementation(() => {
      throw new Error("database unavailable");
    });
    expect(await allowAccountEmail("password-reset", EMAIL)).toBe(true);
  });
});
