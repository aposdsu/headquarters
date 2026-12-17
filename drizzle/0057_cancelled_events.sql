ALTER TABLE "events" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "cancelled_by_member_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "cancel_message" text;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_cancelled_by_member_id_members_id_fk" FOREIGN KEY ("cancelled_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;