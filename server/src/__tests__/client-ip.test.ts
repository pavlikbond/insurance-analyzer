import { afterEach, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";

vi.mock("../db/index.js", () => import("./test-db.js"));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: async () => ({ data: { id: "email" }, error: null }) };
  },
}));

import { db } from "../db/index.js";
import { session, user } from "../db/auth-schema.js";
import { authRoutes } from "../routes/auth.js";
import { clientIp, trustProxy } from "../utils/client-ip.js";

async function build() {
  const app = Fastify({ trustProxy: trustProxy() });
  await app.register(rateLimit, { max: 2, timeWindow: "1 minute", keyGenerator: clientIp });
  app.get("/ip", async (request) => clientIp(request));
  await app.register(authRoutes);
  return app;
}
type App = Awaited<ReturnType<typeof build>>;
const get = (app: App, headers: Record<string, string>) => app.inject({ url: "/ip", headers });

afterEach(() => vi.unstubAllEnvs());

describe("client address", () => {
  it("can't be faked on Render to dodge the rate limit", async () => {
    vi.stubEnv("RENDER", "true");
    const app = await build();
    const statuses = [];
    for (const fake of ["1.1.1.1", "2.2.2.2", "3.3.3.3"]) {
      const res = await get(app, { "x-forwarded-for": `${fake}, 203.0.113.9, 10.0.0.1`, "cf-connecting-ip": "203.0.113.9" });
      statuses.push(res.statusCode);
    }
    expect(statuses).toEqual([200, 200, 429]);
    // Somebody else is not affected
    expect((await get(app, { "cf-connecting-ip": "198.51.100.7" })).body).toBe("198.51.100.7");
  });

  it("never falls back to an address the client chose", async () => {
    vi.stubEnv("RENDER", "true");
    expect((await get(await build(), { "x-forwarded-for": "1.1.1.1, 203.0.113.9" })).body).toBe("203.0.113.9");
  });

  it("ignores forwarded headers away from Render", async () => {
    vi.stubEnv("RENDER", "");
    const res = await get(await build(), { "x-forwarded-for": "1.1.1.1", "cf-connecting-ip": "2.2.2.2" });
    expect(res.body).toBe("127.0.0.1");
  });

  it("is what Better Auth sees, whatever the client sends", async () => {
    vi.stubEnv("RENDER", "true");
    const app = await build();
    const post = (url: string) =>
      app.inject({
        method: "POST",
        url,
        headers: {
          origin: "http://localhost:5173",
          "x-client-ip": "1.1.1.1",
          "x-forwarded-for": "2.2.2.2",
          "cf-connecting-ip": "203.0.113.9",
        },
        payload: { email: "ip@example.com", password: "correct-horse", name: "Ip" },
      });
    expect((await post("/api/auth/sign-up/email")).statusCode).toBe(200);
    await db.update(user).set({ emailVerified: true });
    expect((await post("/api/auth/sign-in/email")).statusCode).toBe(200);
    expect((await db.select().from(session))[0].ipAddress).toBe("203.0.113.9");
  });
});
