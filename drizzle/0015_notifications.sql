CREATE TABLE "notification_seen" (
	"member_id" uuid PRIMARY KEY NOT NULL,
	"seen_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"member_id" uuid NOT NULL,
	"category" text NOT NULL,
	"kind" text NOT NULL,
	"icon" text NOT NULL,
	"parts" jsonb NOT NULL,
	"href" text,
	"actions" text[] DEFAULT '{}' NOT NULL,
	"action_done" text,
	"priority" text,
	"banner_tone" text,
	"popup" boolean DEFAULT false NOT NULL,
	"exec_board" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "notifications_key_unique" UNIQUE("key"),
	CONSTRAINT "notifications_category" CHECK ("notifications"."category" in ('events', 'attendance', 'tasks', 'money', 'announcements', 'blog', 'members', 'system')),
	CONSTRAINT "notifications_priority" CHECK ("notifications"."priority" is null or "notifications"."priority" in ('standard', 'important')),
	CONSTRAINT "notifications_banner_tone" CHECK ("notifications"."banner_tone" is null or "notifications"."banner_tone" in ('urgent', 'warning', 'notice')),
	CONSTRAINT "notifications_action_done_is_listed" CHECK ("notifications"."action_done" is null or "notifications"."action_done" = any("notifications"."actions"))
);
--> statement-breakpoint
ALTER TABLE "notification_seen" ADD CONSTRAINT "notification_seen_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notifications_member_created_idx" ON "notifications" USING btree ("member_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "notifications_created_idx" ON "notifications" USING btree ("created_at");