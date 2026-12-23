CREATE SEQUENCE "public"."messages_member_version" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "chat_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chat_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sees_from" timestamp with time zone NOT NULL,
	"added_by_member_id" uuid,
	"is_admin" boolean DEFAULT false NOT NULL,
	"left_at" timestamp with time zone,
	"left_how" text,
	CONSTRAINT "chat_members_left" CHECK (("chat_members"."left_at" is null) = ("chat_members"."left_how" is null) and ("chat_members"."left_how" is null or "chat_members"."left_how" in ('left', 'removed', 'cancelled', 'followed')))
);
--> statement-breakpoint
CREATE TABLE "chats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"name" text,
	"description" text,
	"photo_file_id" uuid,
	"people_key" text,
	"twin" boolean DEFAULT false NOT NULL,
	"event_id" uuid,
	"series_id" uuid,
	"everyone" boolean DEFAULT false NOT NULL,
	"permissions" jsonb,
	"earlier_visible_since" timestamp with time zone,
	"details_set" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"started_by_member_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"emptied_at" timestamp with time zone,
	"read_only_until" timestamp with time zone,
	"read_only_why" text,
	"deleted_by_member_id" uuid,
	CONSTRAINT "chats_event_id_unique" UNIQUE("event_id"),
	CONSTRAINT "chats_series_id_unique" UNIQUE("series_id"),
	CONSTRAINT "chats_kind" CHECK ("chats"."kind" in ('direct', 'group', 'event', 'chapter')),
	CONSTRAINT "chats_name_length" CHECK (char_length("chats"."name") between 1 and 60),
	CONSTRAINT "chats_description_length" CHECK (char_length("chats"."description") between 1 and 140),
	CONSTRAINT "chats_people_key" CHECK (("chats"."kind" in ('direct', 'group')) = ("chats"."people_key" is not null)),
	CONSTRAINT "chats_twin" CHECK (not "chats"."twin" or "chats"."kind" = 'group'),
	CONSTRAINT "chats_event" CHECK (num_nonnulls("chats"."event_id", "chats"."series_id") <= ("chats"."kind" = 'event')::int),
	CONSTRAINT "chats_chapter" CHECK (("chats"."kind" = 'chapter') = ("chats"."permissions" is not null) and ("chats"."kind" = 'chapter' or (not "chats"."everyone" and "chats"."earlier_visible_since" is null and "chats"."read_only_until" is null))),
	CONSTRAINT "chats_read_only" CHECK (("chats"."read_only_until" is null) = ("chats"."read_only_why" is null) and ("chats"."read_only_why" is null or "chats"."read_only_why" in ('group-deleted', 'deleted')))
);
--> statement-breakpoint
ALTER TABLE "chat_members" ADD CONSTRAINT "chat_members_chat_id_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_members" ADD CONSTRAINT "chat_members_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_members" ADD CONSTRAINT "chat_members_added_by_member_id_members_id_fk" FOREIGN KEY ("added_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_series_id_event_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."event_series"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_started_by_member_id_members_id_fk" FOREIGN KEY ("started_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_deleted_by_member_id_members_id_fk" FOREIGN KEY ("deleted_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_members_in_once" ON "chat_members" USING btree ("chat_id","member_id") WHERE "chat_members"."left_at" is null;--> statement-breakpoint
CREATE INDEX "chat_members_chat_idx" ON "chat_members" USING btree ("chat_id");--> statement-breakpoint
CREATE INDEX "chat_members_member_idx" ON "chat_members" USING btree ("member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chats_same_people_once" ON "chats" USING btree ("kind","people_key") WHERE not "chats"."twin";--> statement-breakpoint
CREATE UNIQUE INDEX "chats_one_for_everyone" ON "chats" USING btree ("everyone") WHERE "chats"."everyone" and "chats"."read_only_until" is null;