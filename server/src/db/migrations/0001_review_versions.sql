CREATE TABLE "review_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"human_review_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"assessment" text NOT NULL,
	"published_by" text,
	"published_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "review_versions_human_review_id_version_unique" UNIQUE("human_review_id","version")
);
--> statement-breakpoint
ALTER TABLE "human_reviews" ADD COLUMN "assessment_draft" text;--> statement-breakpoint
ALTER TABLE "human_reviews" ADD COLUMN "assessment_updated_at" timestamp;--> statement-breakpoint
ALTER TABLE "review_versions" ADD CONSTRAINT "review_versions_human_review_id_human_reviews_id_fk" FOREIGN KEY ("human_review_id") REFERENCES "public"."human_reviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_versions" ADD CONSTRAINT "review_versions_published_by_user_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Reviews delivered before versions existed: keep the current text as version 1. The publisher wasn't recorded.
INSERT INTO "review_versions" ("human_review_id", "version", "assessment", "published_at")
SELECT "id", 1, "assessment", COALESCE("completed_at", "updated_at") FROM "human_reviews"
WHERE "status" = 'completed' AND "assessment" ~ '\S';
