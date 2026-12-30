// Which files browsers may keep: an old index.html would run the previous version of the app after a deploy.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import Fastify from "fastify";
import { registerStaticSite } from "../utils/static-site.js";

const dir = mkdtempSync(path.join(tmpdir(), "static-site-"));
const app = Fastify();

beforeAll(async () => {
  mkdirSync(path.join(dir, "assets"));
  writeFileSync(path.join(dir, "index.html"), "<p>the app</p>");
  writeFileSync(path.join(dir, "robots.txt"), "robots");
  writeFileSync(path.join(dir, "assets", "index-abc123.js"), "script");
  await registerStaticSite(app, dir);
});

afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true });
});

it.each(["/", "/index.html", "/signin", "/reviews/1?from=email"])("sends the page at %s with no-cache", async (url) => {
  const res = await app.inject(url);
  expect(res.statusCode).toBe(200);
  expect(res.body).toBe("<p>the app</p>");
  expect(res.headers["cache-control"]).toBe("no-cache");
});

it("still answers 304 when the page hasn't changed", async () => {
  const { etag } = (await app.inject("/signin")).headers;
  const res = await app.inject({ url: "/signin", headers: { "if-none-match": etag as string } });
  expect(res.statusCode).toBe(304);
  expect(res.headers["cache-control"]).toBe("no-cache");
});

it("lets browsers keep hashed files for good, and others for an hour", async () => {
  expect((await app.inject("/assets/index-abc123.js")).headers["cache-control"]).toBe("public, max-age=31536000, immutable");
  expect((await app.inject("/robots.txt")).headers["cache-control"]).toBe("public, max-age=3600");
});

it("doesn't answer with the app for missing files and API routes", async () => {
  for (const url of ["/assets/old-abc123.js", "/api/unknown"]) expect((await app.inject(url)).statusCode).toBe(404);
});
