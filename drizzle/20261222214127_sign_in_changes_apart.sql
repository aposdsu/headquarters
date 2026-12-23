ALTER TABLE "user" ADD COLUMN "two_step_reset_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "email_changed_by_officer_at" timestamp with time zone;