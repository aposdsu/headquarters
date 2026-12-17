CREATE TABLE "event_check_ins" (
	"event_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"method" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"by_member_id" uuid,
	CONSTRAINT "event_check_ins_event_id_member_id_pk" PRIMARY KEY("event_id","member_id"),
	CONSTRAINT "event_check_ins_method" CHECK ("event_check_ins"."method" in ('qr', 'hand'))
);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "check_in_opens" text DEFAULT '30-before-start' NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "check_in_closes" text DEFAULT 'halfway' NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "check_in_key" text DEFAULT encode(sha256((gen_random_uuid()::text || gen_random_uuid()::text)::bytea), 'hex') NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "check_in_latitude" double precision;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "check_in_longitude" double precision;--> statement-breakpoint
ALTER TABLE "event_check_ins" ADD CONSTRAINT "event_check_ins_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_check_ins" ADD CONSTRAINT "event_check_ins_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_check_ins" ADD CONSTRAINT "event_check_ins_by_member_id_members_id_fk" FOREIGN KEY ("by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_check_ins_member_idx" ON "event_check_ins" USING btree ("member_id");--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_check_in_opens" CHECK ("events"."check_in_opens" in ('30-before-start', 'at-start'));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_check_in_closes" CHECK ("events"."check_in_closes" in ('at-start', '10-after-start', '20-after-start', '30-after-start', '1h-after-start', 'halfway', '1h-before-end', '30-before-end', '10-before-end', 'at-end'));