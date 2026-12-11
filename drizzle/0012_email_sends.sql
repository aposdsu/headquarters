CREATE TABLE "email_sends" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_key" text NOT NULL,
	"address" text NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"held_until" timestamp with time zone,
	CONSTRAINT "email_sends_job_address" UNIQUE("job_key","address")
);
--> statement-breakpoint
CREATE INDEX "email_sends_sent_idx" ON "email_sends" USING btree ("sent_at") WHERE "email_sends"."sent_at" is not null;