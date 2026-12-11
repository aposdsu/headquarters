CREATE TABLE "hidden_calendars" (
	"member_id" uuid NOT NULL,
	"calendar_id" text NOT NULL,
	CONSTRAINT "hidden_calendars_member_id_calendar_id_pk" PRIMARY KEY("member_id","calendar_id")
);
--> statement-breakpoint
ALTER TABLE "hidden_calendars" ADD CONSTRAINT "hidden_calendars_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;