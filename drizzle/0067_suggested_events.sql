ALTER TABLE "events" ADD COLUMN "suggested_by_member_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "suggestion_state" text;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "suggestion_decided_by_member_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "suggestion_decided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "suggestion_decline_reason" text;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_suggested_by_member_id_members_id_fk" FOREIGN KEY ("suggested_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_suggestion_decided_by_member_id_members_id_fk" FOREIGN KEY ("suggestion_decided_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_suggestion_state" CHECK ("events"."suggestion_state" is null or "events"."suggestion_state" in ('waiting', 'declined'));