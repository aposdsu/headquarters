CREATE TABLE "mailbox_reads" (
	"account" text PRIMARY KEY NOT NULL,
	"read_until" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "email_bounced_at" timestamp with time zone;