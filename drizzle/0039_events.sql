CREATE TABLE "event_chairs" (
	"event_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"volunteered" boolean DEFAULT false NOT NULL,
	CONSTRAINT "event_chairs_event_id_member_id_pk" PRIMARY KEY("event_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "event_credits" (
	"event_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"position" smallint NOT NULL,
	"requirement_id" uuid NOT NULL,
	"amount" integer NOT NULL,
	CONSTRAINT "event_credits_event_id_kind_position_pk" PRIMARY KEY("event_id","kind","position"),
	CONSTRAINT "event_credits_kind" CHECK ("event_credits"."kind" in ('attending', 'running', 'driving')),
	CONSTRAINT "event_credits_amount" CHECK ("event_credits"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "event_sign_ups" (
	"event_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_sign_ups_event_id_member_id_pk" PRIMARY KEY("event_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"all_day" boolean DEFAULT false NOT NULL,
	"locations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"organiser_member_id" uuid,
	"volunteer_chairs" smallint,
	"attendance_limit" integer,
	"sign_ups_open_at" timestamp with time zone,
	"sign_ups_lock_at" timestamp with time zone,
	"created_by_member_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_times" CHECK ("events"."ends_at" > "events"."starts_at"),
	CONSTRAINT "events_volunteer_chairs" CHECK ("events"."volunteer_chairs" is null or "events"."volunteer_chairs" > 0),
	CONSTRAINT "events_attendance_limit" CHECK ("events"."attendance_limit" is null or "events"."attendance_limit" > 0)
);
--> statement-breakpoint
ALTER TABLE "event_chairs" ADD CONSTRAINT "event_chairs_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_chairs" ADD CONSTRAINT "event_chairs_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_credits" ADD CONSTRAINT "event_credits_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_credits" ADD CONSTRAINT "event_credits_requirement_id_requirements_id_fk" FOREIGN KEY ("requirement_id") REFERENCES "public"."requirements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_sign_ups" ADD CONSTRAINT "event_sign_ups_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_sign_ups" ADD CONSTRAINT "event_sign_ups_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_organiser_member_id_members_id_fk" FOREIGN KEY ("organiser_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_created_by_member_id_members_id_fk" FOREIGN KEY ("created_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_chairs_member_idx" ON "event_chairs" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "event_credits_requirement_idx" ON "event_credits" USING btree ("requirement_id");--> statement-breakpoint
CREATE INDEX "event_sign_ups_member_idx" ON "event_sign_ups" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "events_starts_at_idx" ON "events" USING btree ("starts_at");