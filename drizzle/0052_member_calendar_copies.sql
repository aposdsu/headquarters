CREATE TABLE "member_calendar_adding" (
	"member_id" uuid PRIMARY KEY NOT NULL,
	"on" boolean DEFAULT true NOT NULL,
	"google_calendar_id" text,
	"stopped_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "member_event_copies" (
	"event_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"google_calendar_id" text NOT NULL,
	CONSTRAINT "member_event_copies_event_id_member_id_pk" PRIMARY KEY("event_id","member_id")
);
--> statement-breakpoint
ALTER TABLE "member_calendar_adding" ADD CONSTRAINT "member_calendar_adding_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_event_copies" ADD CONSTRAINT "member_event_copies_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "member_event_copies_member_idx" ON "member_event_copies" USING btree ("member_id");