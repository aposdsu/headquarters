ALTER TABLE "event_sign_ups" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "event_sign_ups" ADD COLUMN "note_for_everyone" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "event_sign_ups" ADD COLUMN "cancelled_at" timestamp with time zone;