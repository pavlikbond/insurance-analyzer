// Roles, invitations and staff emails, against the real routes, middleware and better-auth handler.
import { generateKeyPairSync, sign } from "node:crypto";
import { Writable } from "node:stream";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import { eq } from "drizzle-orm";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";

vi.mock("../db/index.js", () => import("./test-db.js"));
type Email = { to: string[]; subject: string; html: string; replyTo?: string };
const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: sendEmail };
  },
}));

import { db } from "../db/index.js";
import { account, accountEmailSends, roleChanges, session, staffInvitations, user, verification, type Role } from "../db/auth-schema.js";
import { contracts, humanReviews } from "../db/schema.js";
import { registerRoutes } from "../routes/index.js";
import { auth } from "../utils/auth.js";
import { sendAdminAlertEmail, sendCallPurchasedEmails, sendNewReviewAdminEmail } from "../utils/email.js";
import { serializeRequest } from "../utils/log-url.js";
import { s3Client } from "../utils/s3.js";
import { createInvitation } from "../utils/invitations.js";
import { changeRole, grantAdmin } from "../utils/roles.js";

const PASSWORD = "correct horse";
const ORIGIN = "http://localhost:5173";
const CONFIRMED_URL = `${ORIGIN}/signin?confirmed=1`;
const NO_ID = "00000000-0000-4000-8000-000000000000";

let app: FastifyInstance;
let logs = "";
const adminRoutes: string[] = [];
let ip = 0;

type Session = { cookie: string; id: string; email: string };

/** Each request comes from its own address unless one is given, so rate limits don't carry over between tests. */
function call(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, as?: { cookie: string }, payload?: object, remoteAddress?: string) {
  return app.inject({
    method,
    url,
    headers: { origin: ORIGIN, ...(as && { cookie: as.cookie }) },
    remoteAddress: remoteAddress ?? `10.0.${++ip >> 8}.${ip & 255}`,
    ...(payload && { payload }),
  });
}

const cookieOf = (res: { cookies: { name: string; value: string }[] }) =>
  res.cookies.map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join("; ");

const signIn = (email: string, password = PASSWORD) => call("POST", "/api/auth/sign-in/email", undefined, { email, password });

/** Signs up without confirming the email, which gives no session. */
async function register(email: string, password = PASSWORD): Promise<string> {
  const res = await call("POST", "/api/auth/sign-up/email", undefined, {
    email,
    password,
    name: email.split("@")[0],
    callbackURL: CONFIRMED_URL,
  });
  expect(res.statusCode).toBe(200);
  expect(res.cookies).toEqual([]);
  return res.json().user.id;
}

/** A signed-in account with a confirmed email. Leaves no trace of the confirmation email. */
async function signUp(email: string, role: Role = "customer", password = PASSWORD): Promise<Session> {
  const sent = sendEmail.mock.calls.length;
  const id = await register(email, password);
  sendEmail.mock.calls.splice(sent);
  await db.update(user).set({ role, emailVerified: true }).where(eq(user.id, id));
  const res = await signIn(email, password);
  expect(res.statusCode).toBe(200);
  return { cookie: cookieOf(res), id, email };
}

const roleOf = async (id: string) => (await db.select().from(user).where(eq(user.id, id)))[0].role;
const setRole = (as: Session, id: string, role: string) => call("PATCH", `/api/admin/people/${id}/role`, as, { role });
const sentTo = () => sendEmail.mock.calls.map(([email]) => (email as Email).to);

async function invite(as: Session, email: string, role = "reviewer") {
  const res = await call("POST", "/api/admin/invitations", as, { email, role });
  expect(res.statusCode).toBe(201);
  const body = res.json();
  return { id: body.invitation.id as string, token: (body.link as string).split("/invite/")[1], ...body };
}
const accept = (as: Session | undefined, token: string, password?: string) =>
  call("POST", "/api/invitations/accept", as, { token, password });
const lookup = (token: string, address?: string) => call("POST", "/api/invitations/lookup", undefined, { token }, address);

beforeAll(async () => {
  app = Fastify({
    logger: {
      level: "debug",
      serializers: { req: serializeRequest },
      stream: new Writable({ write: (chunk, _encoding, done) => ((logs += chunk), done()) }),
    },
  });
  app.addHook("onRoute", ({ method, url }) => {
    if (url.startsWith("/api/admin") && method !== "HEAD") adminRoutes.push(`${method} ${url}`);
  });
  await app.register(rateLimit, { max: 100, timeWindow: "1 minute" });
  await app.register(multipart);
  await registerRoutes(app);
  app.setNotFoundHandler((_request, reply) => reply.status(404).send());
});

beforeEach(async () => {
  logs = "";
  sendEmail.mockReset().mockResolvedValue({ data: { id: "email" }, error: null });
  await db.delete(accountEmailSends);
  await db.delete(staffInvitations);
  await db.delete(roleChanges);
  await db.delete(user);
});

describe("who can reach what", () => {
  // [route, request body, status for a reviewer, status for an admin]
  const ROUTES: [string, object | undefined, number, number][] = [
    ["GET /api/admin/reviews", undefined, 200, 200],
    ["GET /api/admin/reviews/:id", undefined, 404, 404],
    ["PATCH /api/admin/reviews/:id", {}, 404, 404],
    ["POST /api/admin/reviews/:id/ai-draft", undefined, 404, 404],
    ["POST /api/admin/reviews/:id/deliver", undefined, 404, 404],
    ["POST /api/admin/reviews/:id/publish", { assessment: "text" }, 404, 404],
    ["POST /api/admin/reviews/:id/refund", { kind: "review" }, 403, 404],
    ["GET /api/admin/people", undefined, 403, 200],
    ["PATCH /api/admin/people/:id/role", { role: "reviewer" }, 403, 404],
    ["GET /api/admin/invitations", undefined, 403, 200],
    ["POST /api/admin/invitations", { email: "new@example.com", role: "reviewer" }, 403, 201],
    ["POST /api/admin/invitations/:id/replace", undefined, 403, 404],
    ["POST /api/admin/invitations/:id/cancel", undefined, 403, 404],
  ];

  it("covers every admin route", () => {
    expect(ROUTES.map(([route]) => route).sort()).toEqual([...adminRoutes].sort());
  });

  it.each(ROUTES)("%s", async (route, body, reviewerStatus, adminStatus) => {
    const [method, url] = route.replace(":id", NO_ID).split(" ") as ["GET" | "POST" | "PATCH", string];
    const status = async (as?: Session) => (await call(method, url, as, body)).statusCode;
    expect(await status()).toBe(401);
    expect(await status(await signUp("customer@example.com"))).toBe(403);
    expect(await status(await signUp("reviewer@example.com", "reviewer"))).toBe(reviewerStatus);
    expect(await status(await signUp("admin@example.com", "admin"))).toBe(adminStatus);
  });

  it("returns the role from /api/user/me", async () => {
    const reviewer = await signUp("reviewer@example.com", "reviewer");
    expect((await call("GET", "/api/user/me", reviewer)).json().role).toBe("reviewer");
  });
});

describe("AI output", () => {
  // Customers must never get AI text: the only AI route is the reviewer's draft under /api/admin.
  it.each(["POST /api/analyses", "GET /api/analyses", "GET /api/analyses/:id", "GET /api/policies/:id/analysis"])(
    "has no customer route %s",
    async (route) => {
      const [method, url] = route.replace(":id", NO_ID).split(" ") as ["GET" | "POST", string];
      const customer = await signUp("customer@example.com");
      expect((await call(method, url, customer, method === "POST" ? { policyId: NO_ID } : undefined)).statusCode).toBe(404);
    }
  );
});

describe("roles", () => {
  it("can't be set through sign-up or a profile update", async () => {
    const res = await call("POST", "/api/auth/sign-up/email", undefined, {
      email: "sneaky@example.com",
      password: PASSWORD,
      name: "Sneaky",
      role: "admin",
    });
    const id = res.json().user.id;
    expect(await roleOf(id)).toBe("customer");
    await db.update(user).set({ emailVerified: true }).where(eq(user.id, id));
    await call("POST", "/api/auth/update-user", { cookie: cookieOf(await signIn("sneaky@example.com")) }, { name: "Renamed", role: "admin" });
    const [row] = await db.select().from(user).where(eq(user.id, id));
    expect(row).toMatchObject({ name: "Renamed", role: "customer" });
  });

  it("applies a revoked role to the very next request, and logs the change", async () => {
    const admin = await signUp("admin@example.com", "admin");
    const reviewer = await signUp("reviewer@example.com", "reviewer");
    expect((await call("GET", "/api/admin/reviews", reviewer)).statusCode).toBe(200);
    expect((await setRole(admin, reviewer.id, "customer")).statusCode).toBe(200);
    expect((await call("GET", "/api/admin/reviews", reviewer)).statusCode).toBe(403);
    expect(await db.select().from(roleChanges)).toMatchObject([
      { userId: reviewer.id, fromRole: "reviewer", toRole: "customer", source: "admin", changedBy: admin.id },
    ]);
  });

  it("rejects unknown roles and accounts", async () => {
    const admin = await signUp("admin@example.com", "admin");
    expect((await setRole(admin, admin.id, "owner")).statusCode).toBe(400);
    expect((await setRole(admin, "nobody", "reviewer")).statusCode).toBe(404);
  });

  it("doesn't let admins change their own role, so the last one stays", async () => {
    const admin = await signUp("admin@example.com", "admin");
    expect((await setRole(admin, admin.id, "customer")).statusCode).toBe(409);
    expect(await roleOf(admin.id)).toBe("admin");
  });

  it("keeps one admin when two remove each other at the same moment", async () => {
    const a = await signUp("a@example.com", "admin");
    const b = await signUp("b@example.com", "admin");
    for (let round = 0; round < 10; round++) {
      await db.update(user).set({ role: "admin" });
      // Past the middleware, as when both requests were let in before either took effect
      const results = await Promise.allSettled([changeRole(a.id, b.id, "customer"), changeRole(b.id, a.id, "customer")]);
      expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect((await db.select().from(user).where(eq(user.role, "admin"))).length).toBe(1);
    }
  });

  it("doesn't let an admin who was just removed invite anyone", async () => {
    const former = await signUp("former@example.com");
    await expect(createInvitation(former.id, "new@example.com", "admin")).rejects.toMatchObject({ statusCode: 403 });
  });

  it("closes a removed admin's way back in: invitations to them and from them", async () => {
    const admin = await signUp("admin@example.com", "admin");
    const other = await signUp("other@example.com", "admin");
    const fromOther = await invite(other, "accomplice@example.com", "admin");
    await setRole(admin, other.id, "reviewer");
    const toOther = await invite(admin, "other@example.com", "admin");
    await setRole(admin, other.id, "customer");
    for (const { token } of [fromOther, toOther]) {
      expect((await lookup(token)).json().error.code).toBe("INVITATION_CANCELLED");
    }
  });

  it("grants the first admin by command, for an existing account only", async () => {
    const { id } = await signUp("owner@example.com");
    expect(await grantAdmin("nobody@example.com")).toBeNull();
    expect(await grantAdmin(" Owner@Example.com")).toBe("customer");
    expect(await grantAdmin("owner@example.com")).toBe("admin");
    expect(await roleOf(id)).toBe("admin");
    expect(await db.select().from(roleChanges)).toMatchObject([{ userId: id, toRole: "admin", source: "command", changedBy: null }]);
  });

  it("searches accounts by name or email, without treating % or _ as wildcards", async () => {
    const admin = await signUp("admin@example.com", "admin");
    await register("jane_doe@example.com");
    await signUp("janexdoe@example.com");
    const search = async (q: string) =>
      (await call("GET", `/api/admin/people?search=${encodeURIComponent(q)}`, admin)).json();
    expect(await search("JANE_")).toMatchObject({ total: 1, people: [{ email: "jane_doe@example.com", role: "customer", emailVerified: false }] });
    expect((await search("")).people[0].email).toBe("admin@example.com");
    expect((await search("%")).total).toBe(0);
  });
});

describe("invitations", () => {
  let admin: Session;
  beforeEach(async () => {
    admin = await signUp("admin@example.com", "admin");
  });

  it("lets the invited person sign up and accept, once", async () => {
    const { token, emailSent, link } = await invite(admin, " New.Person@Example.com ");
    expect(emailSent).toBe(true);
    expect(sentTo()).toEqual([["new.person@example.com"]]);
    expect(sendEmail.mock.calls[0][0].html).toContain(link);
    expect((await lookup(token)).json()).toEqual({ email: "new.person@example.com", role: "reviewer" });

    const person = await signUp("New.Person@example.com");
    expect((await accept(undefined, token, PASSWORD)).statusCode).toBe(401);
    expect((await accept(person, token, PASSWORD)).json()).toEqual({ role: "reviewer" });
    expect((await call("GET", "/api/admin/reviews", person)).statusCode).toBe(200);
    expect(await db.select().from(roleChanges)).toMatchObject([{ userId: person.id, source: "invitation", changedBy: admin.id }]);

    const again = await accept(person, token, PASSWORD);
    expect(again.statusCode).toBe(410);
    expect(again.json().error.code).toBe("INVITATION_USED");
  });

  it("stores only a hash of the token, and never logs it", async () => {
    const { token } = await invite(admin, "new@example.com");
    await lookup(token);
    await app.inject(`/invite/${token}`);
    await app.inject(`/signin?next=${encodeURIComponent(`/invite/${token}`)}`);
    await app.inject(`/reset-password?token=${token}`);
    await app.inject(`/api/auth/reset-password/${token}?callbackURL=${ORIGIN}`);
    expect(logs).toContain("/invite/[redacted]");
    expect(logs).not.toContain(token);
    expect(JSON.stringify(await db.select().from(staffInvitations))).not.toContain(token);
  });

  it("refuses unknown, expired, cancelled and replaced links without saying who they were for", async () => {
    const person = await signUp("new@example.com");
    const check = async (token: string, status: number, code: string) => {
      for (const res of [await lookup(token), await accept(person, token, PASSWORD)]) {
        expect(res.statusCode).toBe(status);
        expect(res.json().error.code).toBe(code);
        expect(res.body).not.toContain("new@example.com");
      }
    };
    await check("made-up", 404, "NOT_FOUND");

    const expired = await invite(admin, "new@example.com");
    await db.update(staffInvitations).set({ expiresAt: new Date(Date.now() - 1000) });
    await check(expired.token, 410, "INVITATION_EXPIRED");

    // Expired invitations don't block a new one; open ones do, until replaced
    const first = await invite(admin, "new@example.com");
    expect((await call("POST", "/api/admin/invitations", admin, { email: "NEW@example.com", role: "admin" })).statusCode).toBe(409);
    const replaced = await call("POST", `/api/admin/invitations/${first.id}/replace`, admin);
    expect(replaced.statusCode).toBe(201);
    await check(first.token, 410, "INVITATION_CANCELLED");

    const { invitation, link } = replaced.json();
    expect((await call("POST", `/api/admin/invitations/${invitation.id}/cancel`, admin)).statusCode).toBe(200);
    await check(link.split("/invite/")[1], 410, "INVITATION_CANCELLED");
    expect(await roleOf(person.id)).toBe("customer");
  });

  it("only works for the invited email", async () => {
    const { token } = await invite(admin, "new@example.com");
    const other = await signUp("other@example.com");
    const res = await accept(other, token, PASSWORD);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("WRONG_ACCOUNT");
    expect(await roleOf(other.id)).toBe("customer");
  });

  it("lets only one of several simultaneous accepts through", async () => {
    const { token } = await invite(admin, "new@example.com");
    const person = await signUp("new@example.com");
    const results = await Promise.all(Array.from({ length: 5 }, () => accept(person, token, PASSWORD)));
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 410, 410, 410, 410]);
    expect(await db.select().from(roleChanges)).toHaveLength(1);
  });

  it("creates one invitation when an admin double-clicks", async () => {
    const create = () => call("POST", "/api/admin/invitations", admin, { email: "new@example.com", role: "reviewer" });
    expect((await Promise.all([create(), create()])).map((r) => r.statusCode).sort()).toEqual([201, 409]);
  });

  it("never lowers a role", async () => {
    const reviewer = await signUp("reviewer@example.com", "reviewer");
    const { token } = await invite(admin, "reviewer@example.com", "admin");
    expect((await call("POST", "/api/admin/invitations", admin, { email: admin.email, role: "reviewer" })).statusCode).toBe(409);
    await db.update(user).set({ role: "admin" }).where(eq(user.id, reviewer.id));
    await db.update(staffInvitations).set({ role: "reviewer" });
    expect((await accept(reviewer, token, PASSWORD)).statusCode).toBe(409);
    expect(await roleOf(reviewer.id)).toBe("admin");
  });

  it("says when the email couldn't be sent, and still gives the link", async () => {
    sendEmail.mockResolvedValue({ data: null, error: { name: "validation_error", message: "test sender" } });
    const { emailSent, token } = await invite(admin, "new@example.com");
    expect(emailSent).toBe(false);
    expect((await lookup(token)).statusCode).toBe(200);
  });

  it("limits how fast links can be tried", async () => {
    const statuses = [];
    for (let i = 0; i < 21; i++) statuses.push((await lookup("guess", "192.0.2.1")).statusCode);
    expect(statuses.slice(0, 20)).toEqual(Array(20).fill(404));
    expect(statuses[20]).toBe(429);
  });
});

describe("when someone else registered the invited email first", () => {
  const EMAIL = "invited@example.com";
  const THEIRS = "squatter's password";
  let token: string;
  let squatter: { id: string; email: string };

  beforeEach(async () => {
    squatter = { id: await register(EMAIL, THEIRS), email: EMAIL };
    ({ token } = await invite(await signUp("admin@example.com", "admin"), EMAIL));
    sendEmail.mockClear();
  });

  /** "Forgot password", using the link from the email that goes to the invited mailbox. */
  async function resetPassword(newPassword: string) {
    await call("POST", "/api/auth/request-password-reset", undefined, { email: EMAIL, redirectTo: `${ORIGIN}/reset-password` });
    const email = sendEmail.mock.calls.at(-1)![0] as Email;
    expect(email.to).toEqual([EMAIL]);
    const resetToken = /\/reset-password\/([\w-]+)/.exec(email.html)![1];
    expect((await call("POST", "/api/auth/reset-password", undefined, { token: resetToken, newPassword })).statusCode).toBe(200);
  }

  async function expectSquatterLockedOut() {
    expect((await signIn(EMAIL, THEIRS)).statusCode).toBe(401);
    expect(await db.select().from(session).where(eq(session.userId, squatter.id))).toHaveLength(1);
  }

  it("never lets them in, and leaves them no password once the real person accepts", async () => {
    expect((await signIn(EMAIL, THEIRS)).statusCode).toBe(403);
    await resetPassword("my own password"); // also confirms the email
    const res = await signIn(EMAIL, "my own password");
    expect(res.statusCode).toBe(200);
    const person = { ...squatter, cookie: cookieOf(res) };
    expect((await accept(person, token, "my own password")).statusCode).toBe(200);
    expect((await call("GET", "/api/admin/reviews", person)).statusCode).toBe(200);
    await expectSquatterLockedOut();
  });

  async function googleSignIn() {
    // A token signed with our own key, which the provider is told to trust instead of Google's
    const google = (await auth.$context).socialProviders.find((provider) => provider.id === "google")!;
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    Object.assign(google.idToken!, { jwks: () => publicKey });
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: "https://accounts.google.com", aud: "google-client", iat: now, exp: now + 600 };
    const profile = { sub: "google-1", email: EMAIL, email_verified: true, name: "Real Person" };
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const unsigned = `${encode({ alg: "RS256", kid: "k" })}.${encode({ ...claims, ...profile })}`;
    const token = `${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url")}`;
    return call("POST", "/api/auth/sign-in/social", undefined, { provider: "google", idToken: { token } });
  }

  it("doesn't link Google to their unverified account", async () => {
    expect((await googleSignIn()).statusCode).toBe(401);
    expect(await db.select().from(account).where(eq(account.userId, squatter.id))).toMatchObject([{ providerId: "credential" }]);
  });

  it("doesn't accept through Google while their password is still on the account", async () => {
    await db.update(user).set({ emailVerified: true }).where(eq(user.id, squatter.id)); // so that Google links to it
    const res = await googleSignIn();
    expect(res.statusCode).toBe(200);
    const person = { ...squatter, cookie: cookieOf(res) };

    const code = async (password?: string) => (await accept(person, token, password)).json().error?.code;
    expect(await code()).toBe("PASSWORD_REQUIRED");
    expect(await code("a guess")).toBe("PASSWORD_INCORRECT");
    expect(await roleOf(squatter.id)).toBe("customer");

    await resetPassword("my own password"); // signs out every device, including theirs
    const back = { ...squatter, cookie: cookieOf(await signIn(EMAIL, "my own password")) };
    expect((await accept(back, token, "my own password")).statusCode).toBe(200);
    await expectSquatterLockedOut();
  });

  it("asks for no password when the account only uses Google", async () => {
    await db.delete(user).where(eq(user.id, squatter.id));
    const res = await googleSignIn();
    const person = { cookie: cookieOf(res), id: res.json().user.id, email: EMAIL };
    expect((await accept(person, token)).json()).toEqual({ role: "reviewer" });
  });
});

describe("confirming an email address", () => {
  const EMAIL = "new@example.com";
  const lastEmail = () => sendEmail.mock.calls.at(-1)![0] as Email;
  /** The path of the confirmation link in the last email. */
  const linkPath = () => {
    const href = /href="([^"]*\/api\/confirm\/[^"]*)"/.exec(lastEmail().html)![1];
    return new URL(href).pathname;
  };
  /** Opens the short link, then better-auth's URL that it leads to. */
  const open = async (link: string) => {
    const short = await call("GET", link);
    expect(short.statusCode).toBe(302);
    const { pathname, search } = new URL(short.headers.location as string);
    expect(pathname).toBe("/api/auth/verify-email");
    return call("GET", pathname + search);
  };
  const later = async (hours: number, check: () => Promise<void>) => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + hours * 60 * 60 * 1000 });
    try {
      await check();
    } finally {
      vi.useRealTimers();
    }
  };
  const verified = async () => (await db.select().from(user).where(eq(user.email, EMAIL)))[0].emailVerified;

  it("is needed before signing in with a password", async () => {
    await register(EMAIL);
    expect(sentTo()).toEqual([[EMAIL]]);
    const refused = await signIn(EMAIL);
    expect(refused.statusCode).toBe(403);
    expect(refused.json().code).toBe("EMAIL_NOT_VERIFIED");
    expect(await db.select().from(session)).toEqual([]);

    const opened = await open(linkPath());
    expect(opened.statusCode).toBe(302);
    expect(opened.headers.location).toBe(CONFIRMED_URL);
    expect(opened.cookies).toEqual([]); // the password is still needed
    expect((await signIn(EMAIL)).statusCode).toBe(200);
  });

  it("doesn't reveal that an account is unconfirmed without its password", async () => {
    await register(EMAIL);
    expect((await signIn(EMAIL, "a wrong password")).statusCode).toBe(401);
  });

  it("sends another link on request, but not for confirmed or unknown addresses", async () => {
    const resend = (email: string) =>
      call("POST", "/api/auth/send-verification-email", undefined, { email, callbackURL: CONFIRMED_URL });
    await register(EMAIL);
    await signUp("done@example.com");
    sendEmail.mockClear();
    await db.delete(accountEmailSends); // as if a minute had passed
    for (const email of [EMAIL, "done@example.com", "unknown@example.com"]) {
      expect((await resend(email)).json()).toEqual({ status: true });
    }
    expect(sentTo()).toEqual([[EMAIL]]);
    await open(linkPath());
    expect(await verified()).toBe(true);
  });

  it("refuses expired and altered links, and says so on the sign-in page", async () => {
    await register(EMAIL);
    const link = linkPath();
    const invalid = `${CONFIRMED_URL}&error=INVALID_TOKEN`;
    for (const altered of [`${link}x`, link.slice(0, -1), "/api/confirm/https%3A%2F%2Fevil.example"]) {
      const res = await call("GET", `${altered}?callbackURL=https://evil.example`);
      expect(res.statusCode).toBe(302);
      expect(res.headers.location).toBe(invalid);
    }
    await later(25, async () => {
      expect((await open(link)).headers.location).toBe(`${CONFIRMED_URL}&error=TOKEN_EXPIRED`);
    });
    // By then the short link itself is gone
    await later(8 * 24, async () => {
      expect((await call("GET", link)).headers.location).toBe(invalid);
    });
    expect(await verified()).toBe(false);
  });

  it("never logs the link's token", async () => {
    await register(EMAIL);
    const link = linkPath();
    const { location } = (await call("GET", link)).headers;
    await open(link);
    expect(logs).toContain("/api/confirm/[redacted]");
    expect(logs).toContain("/api/auth/verify-email?token=[redacted]");
    expect(logs).not.toContain(link.split("/confirm/")[1]);
    expect(logs).not.toContain(new URL(location as string).searchParams.get("token"));
  });

  it("returns to the page the visitor came from, without storing an invitation in it readably", async () => {
    const callbackURL = `${ORIGIN}/signin?next=%2Finvite%2Fsecret-token&confirmed=1`;
    await call("POST", "/api/auth/sign-up/email", undefined, { email: EMAIL, password: PASSWORD, name: "", callbackURL });
    const stored = JSON.stringify(await db.select().from(verification));
    expect(stored).not.toContain("secret-token");
    expect(stored).not.toContain(linkPath().split("/confirm/")[1]);
    expect((await open(linkPath())).headers.location).toBe(callbackURL);
  });

  it("never sends a link that leads to another site", async () => {
    await register(EMAIL);
    await db.delete(accountEmailSends);
    sendEmail.mockClear();
    const context = await auth.$context;
    context.skipOriginCheck = false; // better-auth turns this check off in tests
    try {
      const res = await call("POST", "/api/auth/send-verification-email", undefined, { email: EMAIL, callbackURL: "https://evil.example" });
      expect(res.statusCode).toBe(403);
    } finally {
      context.skipOriginCheck = true;
    }
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("has a short link and replies that reach support", async () => {
    await register(EMAIL);
    expect(linkPath()).toMatch(/^\/api\/confirm\/[\w-]{22}$/);
    expect(lastEmail()).toMatchObject({ replyTo: "support@vettedcoverage.com" });
  });

  it("answers a sign-up for an existing account like any other, and tells only its mailbox", async () => {
    const owner = await signUp(EMAIL);
    const shape = (body: object) => JSON.stringify(body, (key, value) => (["id", "email", "createdAt", "updatedAt", "name"].includes(key) ? "" : value));
    const post = (email: string) =>
      call("POST", "/api/auth/sign-up/email", undefined, { email, password: "another password", name: "", callbackURL: CONFIRMED_URL });
    const existing = await post(EMAIL);
    expect(lastEmail()).toMatchObject({ to: [EMAIL], subject: "You already have an account - Vetted Coverage" });
    const fresh = await post("fresh@example.com");
    expect(existing.statusCode).toBe(fresh.statusCode);
    expect(shape(existing.json())).toBe(shape(fresh.json()));

    expect((await signIn(EMAIL, "another password")).statusCode).toBe(401);
    expect((await call("GET", "/api/user/me", owner)).statusCode).toBe(200);
  });
});

describe("staff emails", () => {
  const ctx = { reviewId: "r1", policyName: "p.pdf", customerEmail: "customer@example.com" };

  beforeEach(async () => {
    for (const [name, role] of [["admin", "admin"], ["reviewer", "reviewer"], ["former", "customer"]] as const) {
      await db.insert(user).values({ id: name, name, email: `${name}@example.com`, role });
    }
  });

  it("sends reviews and calls to reviewers and admins, one email each", async () => {
    await sendNewReviewAdminEmail({ ...ctx, dueAt: new Date() });
    expect(sentTo().sort()).toEqual([["admin@example.com"], ["reviewer@example.com"]]);
    sendEmail.mockClear();
    await sendCallPurchasedEmails(ctx);
    expect(sentTo().sort()).toEqual([["admin@example.com"], ["customer@example.com"], ["reviewer@example.com"]]);
  });

  it("sends payment problems to admins only", async () => {
    await sendAdminAlertEmail("Dispute", "Look at this");
    expect(sentTo()).toEqual([["admin@example.com"]]);
  });

  it("still reaches the others when one email fails", async () => {
    sendEmail.mockResolvedValueOnce({ data: null, error: { name: "validation_error", message: "test sender" } });
    await sendNewReviewAdminEmail({ ...ctx, dueAt: new Date() });
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });
});

describe("deleting a policy", () => {
  type Status = (typeof humanReviews.$inferSelect)["status"];
  const send = vi.spyOn(s3Client, "send");
  beforeEach(() => void send.mockReset().mockImplementation(async () => ({})));

  async function policyWithReview(owner: Session, status: Status) {
    const [policy] = await db
      .insert(contracts)
      .values({
        userId: owner.id,
        fileName: "file",
        originalFileName: "home.pdf",
        s3Key: `policies/${owner.id}/home.pdf`,
        s3Bucket: "test-bucket",
        fileSize: 1,
        coverageStart: "2026-01-01",
      })
      .returning();
    const [review] = await db.insert(humanReviews).values({ userId: owner.id, contractId: policy.id, status }).returning();
    return { policy, review };
  }
  const isDeleted = async (id: string) => (await db.select().from(contracts).where(eq(contracts.id, id)))[0].isDeleted;
  const reviewStatus = async (id: string) => (await db.select().from(humanReviews).where(eq(humanReviews.id, id)))[0].status;

  it("deletes the PDF, and every link to it, but keeps a delivered review", async () => {
    const customer = await signUp("customer@example.com");
    const reviewer = await signUp("reviewer@example.com", "reviewer");
    const { policy, review } = await policyWithReview(customer, "completed");
    const links = async () => [
      (await call("GET", `/api/reviews/${review.id}`, customer)).json().pdfUrl,
      (await call("GET", `/api/admin/reviews/${review.id}`, reviewer)).json().pdfUrl,
    ];
    expect(await links()).toEqual([expect.stringContaining("home.pdf"), expect.stringContaining("home.pdf")]);

    expect((await call("DELETE", `/api/policies/${policy.id}`, customer)).statusCode).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
    const command = send.mock.calls[0][0] as unknown as DeleteObjectCommand;
    expect(command).toBeInstanceOf(DeleteObjectCommand);
    expect(command.input).toEqual({ Bucket: "test-bucket", Key: policy.s3Key });
    expect(await links()).toEqual([undefined, undefined]);
    expect(await reviewStatus(review.id)).toBe("completed");
    expect((await call("POST", `/api/admin/reviews/${review.id}/ai-draft`, reviewer)).statusCode).toBe(400);
  });

  it.each(["queued", "in_progress"] as const)("is refused while a paid review is %s", async (status) => {
    const customer = await signUp("customer@example.com");
    const { policy, review } = await policyWithReview(customer, status);
    expect((await call("DELETE", `/api/policies/${policy.id}`, customer)).statusCode).toBe(409);
    expect(send).not.toHaveBeenCalled();
    expect(await isDeleted(policy.id)).toBe(false);
    expect(await reviewStatus(review.id)).toBe(status);
  });

  it("cancels an unpaid review", async () => {
    const customer = await signUp("customer@example.com");
    const { policy, review } = await policyWithReview(customer, "pending");
    expect((await call("DELETE", `/api/policies/${policy.id}`, customer)).statusCode).toBe(200);
    expect(await reviewStatus(review.id)).toBe("cancelled");
    expect((await call("POST", `/api/reviews/${review.id}/checkout`, customer)).statusCode).toBe(400);
  });

  it("changes nothing if storage fails, so it can be tried again", async () => {
    const customer = await signUp("customer@example.com");
    const { policy, review } = await policyWithReview(customer, "pending");
    send.mockImplementationOnce(async () => Promise.reject(new Error("S3 is down")));
    expect((await call("DELETE", `/api/policies/${policy.id}`, customer)).statusCode).toBe(500);
    expect(await isDeleted(policy.id)).toBe(false);
    expect(await reviewStatus(review.id)).toBe("pending");
    expect((await call("DELETE", `/api/policies/${policy.id}`, customer)).statusCode).toBe(200);
  });

  it("is refused for someone else's policy", async () => {
    const { policy } = await policyWithReview(await signUp("customer@example.com"), "completed");
    const other = await signUp("other@example.com");
    expect((await call("DELETE", `/api/policies/${policy.id}`, other)).statusCode).toBe(404);
    expect(send).not.toHaveBeenCalled();
    expect(await isDeleted(policy.id)).toBe(false);
  });
});

describe("staff accounts are for work only", () => {
  const send = vi.spyOn(s3Client, "send");
  beforeEach(() => void send.mockReset().mockImplementation(async () => ({})));

  function upload(as?: Session) {
    const boundary = "test-boundary";
    const part = (headers: string, body: string) => `--${boundary}\r\nContent-Disposition: form-data; ${headers}\r\n\r\n${body}\r\n`;
    const payload =
      part('name="coverageStart"', "2026-01-01") +
      part('name="file"; filename="home.pdf"\r\nContent-Type: application/pdf', "%PDF-1.4") +
      `--${boundary}--\r\n`;
    return app.inject({
      method: "POST",
      url: "/api/policies/upload",
      headers: { origin: ORIGIN, "content-type": `multipart/form-data; boundary=${boundary}`, ...(as && { cookie: as.cookie }) },
      payload,
    });
  }

  const reviewRequest = (policyId: string) => ({
    policyId,
    intake: { policyType: "homeowners", state: "OH" },
    contactPhone: "555 010 0100",
    contactConsent: true,
  });

  /** A customer's policies: one with an unpaid review, one with a delivered review, so that each could be paid for. */
  async function ownData(owner: Session) {
    const policy = async () =>
      (
        await db
          .insert(contracts)
          .values({
            userId: owner.id,
            fileName: "file",
            originalFileName: "home.pdf",
            s3Key: `policies/${owner.id}/home.pdf`,
            s3Bucket: "test-bucket",
            fileSize: 1,
            coverageStart: "2026-01-01",
          })
          .returning()
      )[0].id;
    const review = async (status: "pending" | "completed") =>
      (await db.insert(humanReviews).values({ userId: owner.id, contractId: await policy(), status }).returning())[0].id;
    return { bare: await policy(), unpaid: await review("pending"), delivered: await review("completed") };
  }

  it.each(["reviewer", "admin"] as const)("refuses new uploads, reviews and payments from a %s", async (role) => {
    const person = await signUp("staff@example.com");
    const { bare, unpaid, delivered } = await ownData(person);
    await db.update(user).set({ role }).where(eq(user.id, person.id)); // the same session, so the role is read afresh
    const before = [await db.select().from(contracts), await db.select().from(humanReviews)];

    for (const res of [
      await upload(person),
      await call("POST", "/api/reviews", person, reviewRequest(bare)),
      await call("POST", `/api/reviews/${unpaid}/checkout`, person),
      await call("POST", `/api/reviews/${delivered}/call-checkout`, person),
    ]) {
      expect(res.statusCode).toBe(403);
      expect(res.json().error).toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("Staff accounts") });
    }
    expect([await db.select().from(contracts), await db.select().from(humanReviews)]).toEqual(before);
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps a promoted customer's data, and lets them use it again once the role is revoked", async () => {
    const admin = await signUp("admin@example.com", "admin");
    const person = await signUp("person@example.com");
    const { delivered } = await ownData(person);
    await setRole(admin, person.id, "reviewer");
    expect((await upload(person)).statusCode).toBe(403);

    await setRole(admin, person.id, "customer");
    expect((await upload(person)).statusCode).toBe(201);
    expect((await call("GET", "/api/policies", person)).json().total).toBe(4);
    expect((await call("GET", `/api/reviews/${delivered}`, person)).statusCode).toBe(200);
  });

  it("still asks signed-out visitors to sign in", async () => {
    expect((await upload()).statusCode).toBe(401);
    expect((await call("POST", "/api/reviews", undefined, reviewRequest(NO_ID))).statusCode).toBe(401);
  });

  it("tells admins which accounts have policies or reviews of their own", async () => {
    const admin = await signUp("admin@example.com", "admin");
    await ownData(await signUp("owner@example.com"));
    const deleted = await signUp("deleted@example.com");
    await ownData(deleted);
    await db.delete(humanReviews).where(eq(humanReviews.userId, deleted.id));
    await db.update(contracts).set({ isDeleted: true }).where(eq(contracts.userId, deleted.id));
    const { people } = (await call("GET", "/api/admin/people", admin)).json();
    expect(Object.fromEntries(people.map((p: { email: string; hasOwnData: boolean }) => [p.email, p.hasOwnData]))).toEqual({
      "admin@example.com": false,
      "owner@example.com": true,
      "deleted@example.com": false,
    });
  });
});

it("signs out every device when the password is reset", async () => {
  const customer = await signUp("customer@example.com");
  expect((await call("GET", "/api/user/me", customer)).statusCode).toBe(200);
  await call("POST", "/api/auth/request-password-reset", undefined, { email: customer.email, redirectTo: `${ORIGIN}/reset-password` });
  const token = /\/reset-password\/([\w-]+)/.exec((sendEmail.mock.calls.at(-1)![0] as Email).html)![1];
  const newPassword = "a new password";
  expect((await call("POST", "/api/auth/reset-password", undefined, { token, newPassword })).statusCode).toBe(200);
  expect((await call("GET", "/api/user/me", customer)).statusCode).toBe(401);
  expect((await signIn(customer.email, newPassword)).statusCode).toBe(200);
});

describe("sign-up without a name", () => {
  it("is accepted, as the sign-up page sends an empty one", async () => {
    const res = await call("POST", "/api/auth/sign-up/email", undefined, {
      email: "noname@example.com",
      password: PASSWORD,
      name: "",
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.name).toBe("");
  });
});
