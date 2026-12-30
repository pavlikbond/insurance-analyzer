CREATE TYPE "public"."call_status" AS ENUM('pending', 'paid', 'refunded');--> statement-breakpoint
CREATE TABLE "cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"intake_answers" jsonb,
	"contact_phone" varchar(50),
	"contact_consent" boolean DEFAULT false NOT NULL,
	"coverage_start" date,
	"coverage_end" date,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cases" ADD CONSTRAINT "cases_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Each policy becomes a case with the same id, so old /policies/:id links can be redirected. The answers come from its
-- latest review, preferring one that wasn't cancelled.
INSERT INTO "cases" ("id", "user_id", "intake_answers", "contact_phone", "contact_consent", "coverage_start", "coverage_end", "created_at", "updated_at")
SELECT p."id", p."user_id", r."intake_answers", r."contact_phone", COALESCE(r."contact_consent", false), p."coverage_start", p."coverage_end", p."created_at", p."updated_at"
FROM "policies" p
LEFT JOIN LATERAL (
	SELECT * FROM "human_reviews" WHERE "contract_id" = p."id" ORDER BY ("status" = 'cancelled'), "created_at" DESC LIMIT 1
) r ON true;--> statement-breakpoint
-- A review without a policy gets a case of its own.
INSERT INTO "cases" ("id", "user_id", "intake_answers", "contact_phone", "contact_consent", "created_at", "updated_at")
SELECT "id", "user_id", "intake_answers", "contact_phone", "contact_consent", "created_at", "updated_at"
FROM "human_reviews" WHERE "contract_id" IS NULL;--> statement-breakpoint
ALTER TABLE "policies" RENAME TO "documents";--> statement-breakpoint
-- Databases from before the baseline still use the name from when the table was called contracts.
ALTER INDEX IF EXISTS "policies_pkey" RENAME TO "documents_pkey";--> statement-breakpoint
ALTER INDEX IF EXISTS "contracts_pkey" RENAME TO "documents_pkey";--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "case_id" uuid;--> statement-breakpoint
UPDATE "documents" SET "case_id" = "id";--> statement-breakpoint
ALTER TABLE "documents" ALTER COLUMN "case_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "human_reviews" ADD COLUMN "case_id" uuid;--> statement-breakpoint
UPDATE "human_reviews" SET "case_id" = COALESCE("contract_id", "id");--> statement-breakpoint
ALTER TABLE "human_reviews" ALTER COLUMN "case_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "human_reviews" ADD CONSTRAINT "human_reviews_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Unpaid duplicates would break the rule below. Two paid open reviews of one policy make this migration fail on purpose.
UPDATE "human_reviews" r SET "status" = 'cancelled', "updated_at" = now()
WHERE r."status" = 'pending' AND EXISTS (
	SELECT 1 FROM "human_reviews" o
	WHERE o."case_id" = r."case_id" AND o."id" <> r."id" AND (
		o."status" IN ('queued', 'in_progress')
		OR (o."status" = 'pending' AND (o."created_at", o."id") > (r."created_at", r."id"))
	)
);--> statement-breakpoint
CREATE UNIQUE INDEX "human_reviews_one_open_per_case" ON "human_reviews" USING btree ("case_id") WHERE "human_reviews"."status" in ('pending', 'queued', 'in_progress');--> statement-breakpoint
CREATE TABLE "calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"case_id" uuid NOT NULL,
	"status" "call_status" DEFAULT 'pending' NOT NULL,
	"checkout_session_id" varchar(255),
	"paid_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- A call gets the id of its review, because checkouts opened before this only name the review (see stripe.ts).
INSERT INTO "calls" ("id", "case_id", "status", "checkout_session_id", "paid_at", "created_at", "updated_at")
SELECT r."id", r."case_id", (CASE WHEN r."call_paid_at" IS NULL THEN 'pending' ELSE 'paid' END)::"call_status", r."call_checkout_session_id", r."call_paid_at", COALESCE(r."call_paid_at", r."updated_at"), r."updated_at"
FROM "human_reviews" r
WHERE r."call_checkout_session_id" IS NOT NULL OR r."call_paid_at" IS NOT NULL
	OR EXISTS (SELECT 1 FROM "payments" p WHERE p."human_review_id" = r."id" AND p."type" = 'call_addon');--> statement-breakpoint
CREATE UNIQUE INDEX "calls_one_pending_per_case" ON "calls" USING btree ("case_id") WHERE "calls"."status" = 'pending';--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "case_id" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "call_id" uuid;--> statement-breakpoint
UPDATE "payments" p SET "case_id" = r."case_id" FROM "human_reviews" r WHERE r."id" = p."human_review_id";--> statement-breakpoint
UPDATE "payments" SET "call_id" = "human_review_id", "human_review_id" = NULL WHERE "type" = 'call_addon' AND "human_review_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_call_id_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."calls"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" DROP COLUMN "user_id";--> statement-breakpoint
ALTER TABLE "documents" DROP COLUMN "coverage_start";--> statement-breakpoint
ALTER TABLE "documents" DROP COLUMN "coverage_end";--> statement-breakpoint
ALTER TABLE "human_reviews" DROP COLUMN "user_id";--> statement-breakpoint
ALTER TABLE "human_reviews" DROP COLUMN "contract_id";--> statement-breakpoint
ALTER TABLE "human_reviews" DROP COLUMN "intake_answers";--> statement-breakpoint
ALTER TABLE "human_reviews" DROP COLUMN "contact_phone";--> statement-breakpoint
ALTER TABLE "human_reviews" DROP COLUMN "contact_consent";--> statement-breakpoint
ALTER TABLE "human_reviews" DROP COLUMN "call_checkout_session_id";--> statement-breakpoint
ALTER TABLE "human_reviews" DROP COLUMN "call_paid_at";
