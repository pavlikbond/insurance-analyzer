-- Admins, reviewers and invitations (docs/TICKETS.md, T21).
-- Idempotent: safe to run more than once. Only ADDs one column, two tables and their indexes; nothing is dropped or
-- rewritten. Keep in step with src/db/auth-schema.ts. A fresh database gets the same thing from `npm run db:push`.

ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "role" text DEFAULT 'customer' NOT NULL
  CONSTRAINT "user_role_check" CHECK ("role" IN ('customer', 'reviewer', 'admin'));

CREATE TABLE IF NOT EXISTS "staff_invitations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "email" text NOT NULL,
  "role" text NOT NULL CONSTRAINT "staff_invitations_role_check" CHECK ("role" IN ('reviewer', 'admin')),
  "token_hash" text NOT NULL CONSTRAINT "staff_invitations_token_hash_unique" UNIQUE,
  "invited_by" text CONSTRAINT "staff_invitations_invited_by_user_id_fk" REFERENCES "user"("id") ON DELETE SET NULL,
  "accepted_by" text CONSTRAINT "staff_invitations_accepted_by_user_id_fk" REFERENCES "user"("id") ON DELETE SET NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "expires_at" timestamp NOT NULL,
  "accepted_at" timestamp,
  "cancelled_at" timestamp
);

-- At most one open invitation per email address
CREATE UNIQUE INDEX IF NOT EXISTS "staff_invitations_open_email_unique" ON "staff_invitations" ("email")
  WHERE "accepted_at" IS NULL AND "cancelled_at" IS NULL;

CREATE TABLE IF NOT EXISTS "role_changes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text CONSTRAINT "role_changes_user_id_user_id_fk" REFERENCES "user"("id") ON DELETE SET NULL,
  "email" text NOT NULL,
  "from_role" text NOT NULL,
  "to_role" text NOT NULL,
  "source" text NOT NULL,
  "changed_by" text CONSTRAINT "role_changes_changed_by_user_id_fk" REFERENCES "user"("id") ON DELETE SET NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);
