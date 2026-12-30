ALTER TABLE "system_admins" ADD COLUMN "pending_email" text;--> statement-breakpoint
ALTER TABLE "system_admins" ADD COLUMN "pending_email_hash" text;--> statement-breakpoint
ALTER TABLE "system_admins" ADD COLUMN "pending_email_expires_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "system_admins_pending_email_unique" ON "system_admins" USING btree ("pending_email_hash");