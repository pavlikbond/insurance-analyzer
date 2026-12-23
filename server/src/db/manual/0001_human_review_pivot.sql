-- Human-review-first pivot (docs/TICKETS.md, T1).
-- Idempotent: safe to run more than once. Only ADDs enum values and columns; nothing is dropped or rewritten.
--
-- Why this is a standalone file: src/db/migrations/0000 is stale relative to schema.ts (it still describes a
-- "contracts" table with contract_year, etc.), so `drizzle-kit generate` cannot produce a clean incremental migration.
-- Either run this file against your database, or run `npm run db:push` (which diffs schema.ts against the live DB).
--
-- Note: ALTER TYPE ... ADD VALUE cannot run inside a transaction block on older Postgres; run statements one by one
-- (psql / Neon SQL editor do this by default).

ALTER TYPE "public"."human_review_status" ADD VALUE IF NOT EXISTS 'queued';
ALTER TYPE "public"."payment_type" ADD VALUE IF NOT EXISTS 'call_addon';

ALTER TABLE "human_reviews" ADD COLUMN IF NOT EXISTS "intake_answers" jsonb;
ALTER TABLE "human_reviews" ADD COLUMN IF NOT EXISTS "contact_phone" varchar(50);
ALTER TABLE "human_reviews" ADD COLUMN IF NOT EXISTS "contact_consent" boolean DEFAULT false NOT NULL;
ALTER TABLE "human_reviews" ADD COLUMN IF NOT EXISTS "assessment" text;
ALTER TABLE "human_reviews" ADD COLUMN IF NOT EXISTS "ai_draft" text;
ALTER TABLE "human_reviews" ADD COLUMN IF NOT EXISTS "paid_at" timestamp;
ALTER TABLE "human_reviews" ADD COLUMN IF NOT EXISTS "due_at" timestamp;
ALTER TABLE "human_reviews" ADD COLUMN IF NOT EXISTS "checkout_session_id" varchar(255);
ALTER TABLE "human_reviews" ADD COLUMN IF NOT EXISTS "call_checkout_session_id" varchar(255);
ALTER TABLE "human_reviews" ADD COLUMN IF NOT EXISTS "call_paid_at" timestamp;
