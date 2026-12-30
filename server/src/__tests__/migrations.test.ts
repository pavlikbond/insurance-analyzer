import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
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

/** Columns, constraints and indexes, without the order columns were added in. */
async function structure(client: PGlite) {
  const list = async (sql: string) => (await client.query<{ line: string }>(sql)).rows.map((r) => r.line);
  return {
    columns: await list(`select concat_ws(' ', table_name, column_name, udt_name, character_maximum_length, is_nullable, column_default) as line
      from information_schema.columns where table_schema = 'public' order by 1`),
    constraints: await list(`select concat_ws(' ', conrelid::regclass, conname, pg_get_constraintdef(oid)) as line
      from pg_constraint where connamespace = 'public'::regnamespace and contype <> 'n' order by 1`),
    indexes: await list(`select indexdef as line from pg_indexes where schemaname = 'public' order by 1`),
    enums: await list(`select concat_ws(' ', typname, enumlabel) as line from pg_enum join pg_type on pg_type.oid = enumtypid order by typname, enumsortorder`),
  };
}

it("ends up with exactly the tables the schema files describe, including handwritten migrations", async () => {
  const migrated = new PGlite();
  await migrate(drizzle(migrated), { migrationsFolder: "src/db/migrations" });
  const fresh = new PGlite();
  for (const sql of await generateMigration(generateDrizzleJson({}), generateDrizzleJson({ ...reviewSchema, ...authSchema }))) await fresh.exec(sql);
  expect(await structure(migrated)).toEqual(await structure(fresh));
});

describe("moving policies and reviews into cases", () => {
  const P = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const R = (n: number) => `10000000-0000-4000-8000-00000000000${n}`;

  async function migrateFrom(data: string) {
    const client = new PGlite();
    const run = async (from: number, to: number) => {
      for (const { tag } of entries.slice(from, to) as unknown as { tag: string }[]) {
        const file = readFileSync(new URL(`${tag}.sql`, folder), "utf8");
        for (const statement of file.split("--> statement-breakpoint")) await client.exec(statement);
      }
    };
    await run(0, 5);
    await client.exec(`insert into "user" (id, name, email) values ('u', 'u', 'u@example.com');`);
    const policy = (n: number) => `('${P(n)}', 'u', 'f', 'home${n}.pdf', 'k', 'b', 1, '2026-01-0${n}', '2027-01-0${n}')`;
    await client.exec(`insert into policies (id, user_id, file_name, original_file_name, s3_key, s3_bucket, file_size, coverage_start, coverage_end)
      values ${[1, 2, 3].map(policy).join()};`);
    await client.exec(data);
    await run(5, 6);
    return async (sql: string) => (await client.query(sql)).rows;
  }

  it("works on a database whose primary key still has the name from before the baseline", async () => {
    const query = await migrateFrom(`alter index policies_pkey rename to contracts_pkey;`);
    expect(await query("select indexname from pg_indexes where tablename = 'documents'")).toEqual([{ indexname: "documents_pkey" }]);
  });

  it("keeps documents, answers, reviews, calls and payments together", async () => {
    const query = await migrateFrom(`
      insert into human_reviews (id, user_id, contract_id, status, intake_answers, contact_phone, contact_consent, call_checkout_session_id, call_paid_at) values
        ('${R(1)}', 'u', '${P(1)}', 'completed', '{"state":"OH"}', '555', true, 'cs_paid', now()),
        ('${R(2)}', 'u', '${P(2)}', 'completed', '{"state":"TX"}', '556', true, 'cs_open', null),
        ('${R(3)}', 'u', null, 'queued', '{"state":"CA"}', '557', true, null, null);
      insert into payments (user_id, stripe_payment_intent_id, amount, status, type, human_review_id) values
        ('u', 'pi_review', 25000, 'succeeded', 'human_review', '${R(1)}'), ('u', 'pi_call', 10000, 'succeeded', 'call_addon', '${R(1)}');`);
    expect(await query(`select id, intake_answers->>'state' as state, contact_phone, contact_consent, coverage_start::text from cases order by id`)).toEqual([
      { id: P(1), state: "OH", contact_phone: "555", contact_consent: true, coverage_start: "2026-01-01" },
      { id: P(2), state: "TX", contact_phone: "556", contact_consent: true, coverage_start: "2026-01-02" },
      { id: P(3), state: null, contact_phone: null, contact_consent: false, coverage_start: "2026-01-03" },
      { id: R(3), state: "CA", contact_phone: "557", contact_consent: true, coverage_start: null },
    ]);
    expect(await query("select id from documents where case_id = id")).toHaveLength(3);
    expect(await query("select id, case_id from human_reviews order by id")).toEqual([
      { id: R(1), case_id: P(1) },
      { id: R(2), case_id: P(2) },
      { id: R(3), case_id: R(3) },
    ]);
    expect(await query("select id, case_id, status, checkout_session_id from calls order by id")).toEqual([
      { id: R(1), case_id: P(1), status: "paid", checkout_session_id: "cs_paid" },
      { id: R(2), case_id: P(2), status: "pending", checkout_session_id: "cs_open" },
    ]);
    expect(await query("select stripe_payment_intent_id as pi, case_id, human_review_id, call_id from payments order by 1")).toEqual([
      { pi: "pi_call", case_id: P(1), human_review_id: null, call_id: R(1) },
      { pi: "pi_review", case_id: P(1), human_review_id: R(1), call_id: null },
    ]);
  });

  it("cancels unpaid duplicates, keeping the paid or newest one", async () => {
    const query = await migrateFrom(`
      insert into human_reviews (id, user_id, contract_id, status, created_at) values
        ('${R(1)}', 'u', '${P(1)}', 'queued', '2026-01-01'), ('${R(2)}', 'u', '${P(1)}', 'pending', '2026-01-02'),
        ('${R(3)}', 'u', '${P(2)}', 'pending', '2026-01-01'), ('${R(4)}', 'u', '${P(2)}', 'pending', '2026-01-02');`);
    expect((await query("select status from human_reviews order by id")).map((r) => (r as { status: string }).status)).toEqual([
      "queued", "cancelled", "cancelled", "pending",
    ]);
  });
});
