ALTER TABLE "admins" ADD COLUMN "added_by_system_admin" text;--> statement-breakpoint
ALTER TABLE "system_admins" ADD COLUMN "first_name" text;--> statement-breakpoint
ALTER TABLE "system_admins" ADD COLUMN "last_name" text;