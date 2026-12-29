// Stands in for ../db/index in tests: an in-memory Postgres (PGlite) with the tables from the schema files.
//
// PGlite has one connection, so transactions run one after another and it can't show that row locks work. To check
// that too, point TEST_POSTGRES_URL at an EMPTY throwaway Postgres database and run one test file; its data is deleted.
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import * as reviewSchema from "../db/schema";
import * as authSchema from "../db/auth-schema";

const schema = { ...reviewSchema, ...authSchema };
const statements = await generateMigration(generateDrizzleJson({}), generateDrizzleJson(schema));

async function connect() {
  if (process.env.TEST_POSTGRES_URL) {
    const { default: postgres } = await import("postgres");
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const client = postgres(process.env.TEST_POSTGRES_URL, { max: 10 });
    for (const sql of statements) await client.unsafe(sql);
    return drizzle(client, { schema });
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const client = new PGlite();
  for (const sql of statements) await client.exec(sql);
  return drizzle(client, { schema });
}

export const db = await connect();
