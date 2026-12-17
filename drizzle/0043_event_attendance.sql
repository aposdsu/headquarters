CREATE TABLE "event_attendance" (
	"event_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"summary" text,
	"arrived" text,
	"left_at" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_attendance_event_id_member_id_pk" PRIMARY KEY("event_id","member_id"),
	CONSTRAINT "event_attendance_one_kind" CHECK (("event_attendance"."summary" is not null and "event_attendance"."arrived" is null and "event_attendance"."left_at" is null) or ("event_attendance"."summary" is null and "event_attendance"."arrived" is not null and "event_attendance"."left_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "event_attendance" ADD CONSTRAINT "event_attendance_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_attendance" ADD CONSTRAINT "event_attendance_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_attendance_member_idx" ON "event_attendance" USING btree ("member_id");