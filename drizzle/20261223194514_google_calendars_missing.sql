CREATE TABLE "google_calendars_missing" (
	"google_calendar_id" text PRIMARY KEY NOT NULL,
	"since" timestamp with time zone NOT NULL,
	"days" smallint NOT NULL,
	"last_on" date NOT NULL
);
--> statement-breakpoint
ALTER TABLE "calendars" ADD COLUMN "google_made_at" timestamp with time zone;