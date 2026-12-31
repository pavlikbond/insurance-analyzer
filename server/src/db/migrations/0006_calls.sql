CREATE TYPE "public"."call_outcome" AS ENUM('talked', 'no_answer');--> statement-breakpoint
CREATE TABLE "call_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"call_id" uuid NOT NULL,
	"outcome" "call_outcome" NOT NULL,
	"left_message" boolean DEFAULT false NOT NULL,
	"duration_minutes" integer,
	"notes" text DEFAULT '' NOT NULL,
	"made_by" text,
	"made_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "claimed_by" text;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "scheduled_at" timestamp;--> statement-breakpoint
ALTER TABLE "call_attempts" ADD CONSTRAINT "call_attempts_call_id_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."calls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_attempts" ADD CONSTRAINT "call_attempts_made_by_user_id_fk" FOREIGN KEY ("made_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "call_attempts_one_talked_per_call" ON "call_attempts" USING btree ("call_id") WHERE "call_attempts"."outcome" = 'talked';--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_claimed_by_user_id_fk" FOREIGN KEY ("claimed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;