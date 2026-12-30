ALTER TABLE "analyses" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "comparisons" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "email_notifications" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "subscriptions" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "analyses" CASCADE;--> statement-breakpoint
DROP TABLE "comparisons" CASCADE;--> statement-breakpoint
DROP TABLE "email_notifications" CASCADE;--> statement-breakpoint
DROP TABLE "subscriptions" CASCADE;--> statement-breakpoint
ALTER TABLE "human_reviews" DROP COLUMN "analysis_id";--> statement-breakpoint
ALTER TABLE "human_reviews" DROP COLUMN "comparison_id";--> statement-breakpoint
DROP TYPE "public"."email_notification_status";--> statement-breakpoint
DROP TYPE "public"."email_notification_type";