import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, it } from "vitest";
import * as authSchema from "../db/auth-schema";
import * as reviewSchema from "../db/schema";

const folder = new URL("../db/migrations/", import.meta.url);
const readJson = (file: string) => JSON.parse(readFileSync(new URL(file, folder), "utf8"));
const entries: { idx: number; when: number }[] = readJson("meta/_journal.json").entries;

it("has a migration for every schema change (if this fails, run npm run db:generate)", async () => {
  const latest = readJson(`meta/${String(entries.at(-1)!.idx).padStart(4, "0")}_snapshot.json`);
  const missing = await generateMigration(latest, generateDrizzleJson({ ...reviewSchema, ...authSchema }, latest.id));
  expect(missing).toEqual([]);
});

// The migrator skips any migration dated before the newest one it has already applied.
it("lists migrations in date order", () => {
  const dates = entries.map((entry) => entry.when);
  expect(dates).toEqual([...new Set(dates)].sort((a, b) => a - b));
});

it("builds an empty database, and changes nothing the second time", async () => {
  const client = new PGlite();
  const migrationsFolder = "src/db/migrations";
  const applied = async () => (await client.query("select * from drizzle.__drizzle_migrations")).rows.length;
  await migrate(drizzle(client), { migrationsFolder });
  expect(await applied()).toBe(entries.length);
  await migrate(drizzle(client), { migrationsFolder });
  expect(await applied()).toBe(entries.length);
});

it("signs out only the accounts that never confirmed their email, and keeps them", async () => {
  const client = new PGlite();
  await migrate(drizzle(client), { migrationsFolder: "src/db/migrations" });
  await client.exec(`
    INSERT INTO "user" (id, name, email, email_verified) VALUES ('yes', '', 'yes@example.com', true), ('no', '', 'no@example.com', false);
    INSERT INTO session (id, token, user_id, expires_at, updated_at) VALUES ('s1', 't1', 'yes', now(), now()), ('s2', 't2', 'no', now(), now());
  `);
  await client.exec(readFileSync(new URL("0002_sign_out_unverified.sql", folder), "utf8"));
  expect((await client.query("select user_id from session")).rows).toEqual([{ user_id: "yes" }]);
  expect((await client.query('select id from "user"')).rows).toHaveLength(2);
});
