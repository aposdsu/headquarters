CREATE TABLE "google_copy_writes" (
	"event_id" uuid NOT NULL,
	"google_calendar_id" text NOT NULL,
	"sending_until" timestamp with time zone,
	CONSTRAINT "google_copy_writes_event_id_google_calendar_id_pk" PRIMARY KEY("event_id","google_calendar_id")
);
