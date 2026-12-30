import { sql } from "drizzle-orm";
import { pgTable, text, timestamp, boolean, integer, uuid, uniqueIndex, primaryKey, check } from "drizzle-orm/pg-core";

export const ROLES = ["customer", "reviewer", "admin"] as const;
export type Role = (typeof ROLES)[number];
export const STAFF_ROLES = ["reviewer", "admin"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull(),
  // Deliberately not declared in the better-auth config (utils/auth.ts): better-auth ignores fields it doesn't know,
  // so no sign-up or profile update can set it. Only utils/roles.ts and accepting an invitation change it.
  role: text("role", { enum: ROLES }).default("customer").notNull(),
}, (table) => [check("user_role_check", sql`${table.role} IN ('customer', 'reviewer', 'admin')`)]);

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull(),
});

/** Invitations to become a reviewer or admin. Only a hash of the link's token is stored. */
export const staffInvitations = pgTable("staff_invitations", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull(), // lower case
  role: text("role", { enum: STAFF_ROLES }).notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  invitedBy: text("invited_by").references(() => user.id, { onDelete: "set null" }),
  acceptedBy: text("accepted_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  acceptedAt: timestamp("accepted_at"),
  cancelledAt: timestamp("cancelled_at"),
}, (table) => [
  // At most one open invitation per email address
  uniqueIndex("staff_invitations_open_email_unique")
    .on(table.email)
    .where(sql`${table.acceptedAt} IS NULL AND ${table.cancelledAt} IS NULL`),
  check("staff_invitations_role_check", sql`${table.role} IN ('reviewer', 'admin')`),
]);

/** Who got which role, when and how. Rows outlive the accounts they mention. */
export const roleChanges = pgTable("role_changes", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  email: text("email").notNull(),
  fromRole: text("from_role", { enum: ROLES }).notNull(),
  toRole: text("to_role", { enum: ROLES }).notNull(),
  source: text("source", { enum: ["admin", "invitation", "command"] }).notNull(),
  // The admin who made the change or sent the invitation; empty for the command
  changedBy: text("changed_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const ACCOUNT_EMAIL_KINDS = ["confirmation", "existing-account", "password-reset"] as const;
export type AccountEmailKind = (typeof ACCOUNT_EMAIL_KINDS)[number];

/** How many account emails an address was sent lately. Only utils/email-limits.ts uses it, and it deletes old rows. */
export const accountEmailSends = pgTable("account_email_sends", {
  recipientHash: text("recipient_hash").notNull(),
  kind: text("kind", { enum: ACCOUNT_EMAIL_KINDS }).notNull(),
  sendCount: integer("send_count").notNull(), // since windowStartedAt
  windowStartedAt: timestamp("window_started_at").notNull(),
  lastSentAt: timestamp("last_sent_at").notNull(),
}, (table) => [primaryKey({ columns: [table.recipientHash, table.kind] })]);

// Export types
export type User = typeof user.$inferSelect;
export type NewUser = typeof user.$inferInsert;
export type Session = typeof session.$inferSelect;
export type NewSession = typeof session.$inferInsert;
export type Account = typeof account.$inferSelect;
export type NewAccount = typeof account.$inferInsert;
export type Verification = typeof verification.$inferSelect;
export type NewVerification = typeof verification.$inferInsert;
