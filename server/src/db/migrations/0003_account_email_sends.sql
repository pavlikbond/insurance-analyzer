CREATE TABLE "account_email_sends" (
	"recipient_hash" text NOT NULL,
	"kind" text NOT NULL,
	"send_count" integer NOT NULL,
	"window_started_at" timestamp NOT NULL,
	"last_sent_at" timestamp NOT NULL,
	CONSTRAINT "account_email_sends_recipient_hash_kind_pk" PRIMARY KEY("recipient_hash","kind")
);
