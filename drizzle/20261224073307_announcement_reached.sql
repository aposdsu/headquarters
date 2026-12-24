CREATE TABLE "announcement_reached" (
	"announcement_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	CONSTRAINT "announcement_reached_announcement_id_member_id_pk" PRIMARY KEY("announcement_id","member_id")
);
--> statement-breakpoint
ALTER TABLE "announcement_reached" ADD CONSTRAINT "announcement_reached_announcement_id_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "public"."announcements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_reached" ADD CONSTRAINT "announcement_reached_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Announcements already posted: whoever still has a notification was told.
INSERT INTO "announcement_reached" ("announcement_id", "member_id")
SELECT "announcements"."id", "notifications"."member_id"
FROM "notifications"
JOIN "announcements" ON "notifications"."key" = 'announcement:' || "announcements"."id" || ':' || "notifications"."member_id"
ON CONFLICT DO NOTHING;
