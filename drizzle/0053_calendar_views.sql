CREATE TABLE "hidden_chapter_calendars" (
	"member_id" uuid NOT NULL,
	"calendar_id" uuid NOT NULL,
	CONSTRAINT "hidden_chapter_calendars_member_id_calendar_id_pk" PRIMARY KEY("member_id","calendar_id")
);
--> statement-breakpoint
CREATE TABLE "member_calendar_views" (
	"member_id" uuid NOT NULL,
	"screen" text NOT NULL,
	"view" text NOT NULL,
	CONSTRAINT "member_calendar_views_member_id_screen_pk" PRIMARY KEY("member_id","screen"),
	CONSTRAINT "member_calendar_views_screen" CHECK ("member_calendar_views"."screen" in ('phone', 'large')),
	CONSTRAINT "member_calendar_views_view" CHECK ("member_calendar_views"."view" in ('list', 'day', 'week', 'month'))
);
--> statement-breakpoint
ALTER TABLE "hidden_chapter_calendars" ADD CONSTRAINT "hidden_chapter_calendars_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hidden_chapter_calendars" ADD CONSTRAINT "hidden_chapter_calendars_calendar_id_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."calendars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_calendar_views" ADD CONSTRAINT "member_calendar_views_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;