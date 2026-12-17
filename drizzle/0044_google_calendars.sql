CREATE TABLE "calendars" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"requirement_id" uuid,
	"name" text NOT NULL,
	"color" text NOT NULL,
	"google_calendar_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendars_requirement_id_unique" UNIQUE("requirement_id"),
	CONSTRAINT "calendars_color" CHECK ("calendars"."color" in ('blue', 'green', 'purple', 'orange', 'pink', 'yellow', 'red', 'gray'))
);
--> statement-breakpoint
CREATE TABLE "google_event_copies" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"google_calendar_id" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "calendar_id" uuid;--> statement-breakpoint
ALTER TABLE "calendars" ADD CONSTRAINT "calendars_requirement_id_requirements_id_fk" FOREIGN KEY ("requirement_id") REFERENCES "public"."requirements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_calendar_id_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."calendars"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Every requirement has a calendar, with its name and color.
INSERT INTO "calendars" ("requirement_id", "name", "color") SELECT "id", "name", "color" FROM "requirements";
