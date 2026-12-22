CREATE TABLE "group_email_skipped" (
	"group_email_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"reason" text NOT NULL,
	CONSTRAINT "group_email_skipped_group_email_id_member_id_pk" PRIMARY KEY("group_email_id","member_id"),
	CONSTRAINT "group_email_skipped_reason" CHECK ("group_email_skipped"."reason" in ('bounces', 'no-email'))
);
--> statement-breakpoint
ALTER TABLE "group_emails" ADD COLUMN "skipped_no_email" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "group_email_skipped" ADD CONSTRAINT "group_email_skipped_group_email_id_group_emails_id_fk" FOREIGN KEY ("group_email_id") REFERENCES "public"."group_emails"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_email_skipped" ADD CONSTRAINT "group_email_skipped_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;