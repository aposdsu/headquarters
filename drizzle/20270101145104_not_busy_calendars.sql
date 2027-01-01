CREATE TABLE "not_busy_calendars" (
	"member_id" uuid NOT NULL,
	"calendar_id" text NOT NULL,
	CONSTRAINT "not_busy_calendars_member_id_calendar_id_pk" PRIMARY KEY("member_id","calendar_id")
);
--> statement-breakpoint
ALTER TABLE "not_busy_calendars" ADD CONSTRAINT "not_busy_calendars_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
INSERT INTO "not_busy_calendars" ("member_id", "calendar_id") SELECT "member_id", "calendar_id" FROM "hidden_calendars";
