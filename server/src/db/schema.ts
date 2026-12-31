import { sql } from "drizzle-orm";
import { pgTable, uuid, varchar, text, integer, timestamp, date, jsonb, pgEnum, boolean, unique, uniqueIndex } from "drizzle-orm/pg-core";
import { user } from "./auth-schema";

// Enums
export const subscriptionStatusEnum = pgEnum("subscription_status", ["active", "canceled", "past_due", "trialing"]);
export const subscriptionPlanEnum = pgEnum("subscription_plan", ["ai_analyzer", "ai_analyzer_plus"]);
export const documentStatusEnum = pgEnum("contract_status", ["uploaded", "processing", "analyzed", "failed"]);
// pending = created, awaiting payment; queued = paid, waiting for reviewer
export const humanReviewStatusEnum = pgEnum("human_review_status", [
  "pending",
  "queued",
  "in_progress",
  "completed",
  "cancelled",
]);
// pending = created, awaiting payment
export const callStatusEnum = pgEnum("call_status", ["pending", "paid", "refunded"]);
export const callOutcomeEnum = pgEnum("call_outcome", ["talked", "no_answer"]);
export const paymentStatusEnum = pgEnum("payment_status", ["pending", "succeeded", "failed", "refunded"]);
export const paymentTypeEnum = pgEnum("payment_type", ["subscription", "human_review", "one_time", "call_addon"]);

// User profiles table - extends better-auth user with app-specific fields
export const userProfiles = pgTable("user_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => user.id, { onDelete: "cascade" }),
  stripeCustomerId: varchar("stripe_customer_id", { length: 255 }),
  subscriptionStatus: subscriptionStatusEnum("subscription_status"),
  subscriptionPlan: subscriptionPlanEnum("subscription_plan"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// What a customer asks us to look at: their documents, answers and everything we do about them.
// There is no status here on purpose. It is worked out from the reviews and calls, so the two can't disagree.
export const cases = pgTable("cases", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  // Customer-provided context (property type, state, claims history, concerns, ...)
  intakeAnswers: jsonb("intake_answers"),
  contactPhone: varchar("contact_phone", { length: 50 }),
  contactConsent: boolean("contact_consent").notNull().default(false),
  coverageStart: date("coverage_start"), // YYYY-MM-DD
  coverageEnd: date("coverage_end"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// The files of a case. Deleting one deletes the PDF but keeps the row.
export const documents = pgTable("documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id")
    .notNull()
    .references(() => cases.id, { onDelete: "cascade" }),
  fileName: varchar("file_name", { length: 255 }).notNull(),
  originalFileName: varchar("original_file_name", { length: 255 }).notNull(),
  s3Key: varchar("s3_key", { length: 500 }).notNull(),
  s3Bucket: varchar("s3_bucket", { length: 255 }).notNull(),
  fileSize: integer("file_size").notNull(),
  mimeType: varchar("mime_type", { length: 100 }).notNull().default("application/pdf"),
  description: text("description"),
  status: documentStatusEnum("status").notNull().default("uploaded"),
  isDeleted: boolean("is_deleted").notNull().default(false),
  uploadedAt: timestamp("uploaded_at").notNull().defaultNow(),
  processedAt: timestamp("processed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Written reviews by a person. A case can have several, but only one that is still open.
export const humanReviews = pgTable(
  "human_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    caseId: uuid("case_id")
      .notNull()
      .references(() => cases.id, { onDelete: "cascade" }),
    status: humanReviewStatusEnum("status").notNull().default("pending"),
    // User-facing written assessment (markdown). Only exposed to the customer once status = completed, and from then on
    // only changed by publishing an update.
    assessment: text("assessment"),
    // Unpublished edits to a delivered review (null = none). Never shown to customers.
    assessmentDraft: text("assessment_draft"),
    // When the latest update was published (null = unchanged since delivery)
    assessmentUpdatedAt: timestamp("assessment_updated_at"),
    // Admin-only AI draft to help the reviewer get started. Never shown to customers.
    aiDraft: text("ai_draft"),
    requestedAt: timestamp("requested_at").notNull().defaultNow(),
    paidAt: timestamp("paid_at"),
    dueAt: timestamp("due_at"),
    completedAt: timestamp("completed_at"),
    // Internal reviewer notes (never exposed to customers)
    reviewerNotes: text("reviewer_notes"),
    checkoutSessionId: varchar("checkout_session_id", { length: 255 }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("human_reviews_one_open_per_case")
      .on(table.caseId)
      .where(sql`${table.status} in ('pending', 'queued', 'in_progress')`),
  ]
);

// 30-minute calls about a case. A refunded call stays, and buying another one adds a row.
// `status` is only about the payment. A call is completed once one of its attempts reached the customer.
export const calls = pgTable(
  "calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    caseId: uuid("case_id")
      .notNull()
      .references(() => cases.id, { onDelete: "cascade" }),
    status: callStatusEnum("status").notNull().default("pending"),
    checkoutSessionId: varchar("checkout_session_id", { length: 255 }),
    paidAt: timestamp("paid_at"),
    // Who will make the call. Only shown to staff.
    claimedBy: text("claimed_by").references(() => user.id, { onDelete: "set null" }),
    // The time agreed with the customer by email, who sees it too
    scheduledAt: timestamp("scheduled_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [uniqueIndex("calls_one_pending_per_case").on(table.caseId).where(sql`${table.status} = 'pending'`)]
);

// Every time staff phoned a customer about a paid call. Never shown to customers.
export const callAttempts = pgTable(
  "call_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    callId: uuid("call_id")
      .notNull()
      .references(() => calls.id, { onDelete: "cascade" }),
    outcome: callOutcomeEnum("outcome").notNull(),
    leftMessage: boolean("left_message").notNull().default(false),
    durationMinutes: integer("duration_minutes"), // only when they talked
    notes: text("notes").notNull().default(""),
    madeBy: text("made_by").references(() => user.id, { onDelete: "set null" }),
    madeAt: timestamp("made_at").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [uniqueIndex("call_attempts_one_talked_per_call").on(table.callId).where(sql`${table.outcome} = 'talked'`)]
);

// Every text of a review that the customer has been able to see. Version 1 is the delivered one.
export const reviewVersions = pgTable(
  "review_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    humanReviewId: uuid("human_review_id")
      .notNull()
      .references(() => humanReviews.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    assessment: text("assessment").notNull(),
    // Null for versions recorded after the fact, where the publisher isn't known
    publishedBy: text("published_by").references(() => user.id, { onDelete: "set null" }),
    publishedAt: timestamp("published_at").notNull().defaultNow(),
  },
  (table) => [unique().on(table.humanReviewId, table.version)]
);

// Payments table
export const payments = pgTable("payments", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  stripePaymentIntentId: varchar("stripe_payment_intent_id", { length: 255 }).notNull().unique(),
  amount: integer("amount").notNull(), // in cents
  currency: varchar("currency", { length: 10 }).notNull().default("usd"),
  status: paymentStatusEnum("status").notNull(),
  type: paymentTypeEnum("type").notNull(),
  caseId: uuid("case_id").references(() => cases.id, { onDelete: "set null" }),
  // What it paid for: one of these two
  humanReviewId: uuid("human_review_id").references(() => humanReviews.id, { onDelete: "set null" }),
  callId: uuid("call_id").references(() => calls.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Export types
export type UserProfile = typeof userProfiles.$inferSelect;
export type NewUserProfile = typeof userProfiles.$inferInsert;
export type Case = typeof cases.$inferSelect;
export type Document = typeof documents.$inferSelect;
export type HumanReview = typeof humanReviews.$inferSelect;
export type NewHumanReview = typeof humanReviews.$inferInsert;
export type Payment = typeof payments.$inferSelect;
export type NewPayment = typeof payments.$inferInsert;
