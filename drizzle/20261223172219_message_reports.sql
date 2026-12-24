CREATE TABLE "message_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"chat_id" uuid,
	"messages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"group_details" jsonb,
	"reporter_member_id" uuid,
	"reported_member_id" uuid,
	"reason" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"message_removed_at" timestamp with time zone,
	"message_removed_by_member_id" uuid,
	"closed_at" timestamp with time zone,
	"closed_by_member_id" uuid,
	"closing_note" text,
	CONSTRAINT "message_reports_kind" CHECK ("message_reports"."kind" in ('message', 'group') and ("message_reports"."kind" = 'group') = ("message_reports"."group_details" is not null) and ("message_reports"."kind" = 'message') = (jsonb_array_length("message_reports"."messages") > 0)),
	CONSTRAINT "message_reports_reason" CHECK ("message_reports"."reason" in ('harassment', 'unsafe', 'spam', 'other')),
	CONSTRAINT "message_reports_closed" CHECK ("message_reports"."closed_at" is not null or ("message_reports"."closed_by_member_id" is null and "message_reports"."closing_note" is null))
);
--> statement-breakpoint
CREATE TABLE "message_sending_off" (
	"member_id" uuid PRIMARY KEY NOT NULL,
	"turned_off_at" timestamp with time zone DEFAULT now() NOT NULL,
	"turned_off_by_member_id" uuid,
	"report_id" uuid
);
--> statement-breakpoint
ALTER TABLE "message_reports" ADD CONSTRAINT "message_reports_chat_id_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."chats"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_reports" ADD CONSTRAINT "message_reports_reporter_member_id_members_id_fk" FOREIGN KEY ("reporter_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_reports" ADD CONSTRAINT "message_reports_reported_member_id_members_id_fk" FOREIGN KEY ("reported_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_reports" ADD CONSTRAINT "message_reports_message_removed_by_member_id_members_id_fk" FOREIGN KEY ("message_removed_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_reports" ADD CONSTRAINT "message_reports_closed_by_member_id_members_id_fk" FOREIGN KEY ("closed_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_sending_off" ADD CONSTRAINT "message_sending_off_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_sending_off" ADD CONSTRAINT "message_sending_off_turned_off_by_member_id_members_id_fk" FOREIGN KEY ("turned_off_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_sending_off" ADD CONSTRAINT "message_sending_off_report_id_message_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."message_reports"("id") ON DELETE set null ON UPDATE no action;