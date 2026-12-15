CREATE TABLE "profile_answers" (
	"member_id" uuid NOT NULL,
	"field_id" uuid NOT NULL,
	"value" text,
	"visibility" text,
	CONSTRAINT "profile_answers_member_id_field_id_pk" PRIMARY KEY("member_id","field_id"),
	CONSTRAINT "profile_answers_visibility" CHECK ("profile_answers"."visibility" in ('everyone', 'some', 'officers', 'private'))
);
--> statement-breakpoint
CREATE TABLE "profile_fields" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"visibility" text NOT NULL,
	"audience" jsonb DEFAULT '{"accountTypeIds":[],"groupIds":[],"positionIds":[]}'::jsonb NOT NULL,
	"who_decides" text NOT NULL,
	"who_edits" text NOT NULL,
	"ask_during_onboarding" boolean DEFAULT false NOT NULL,
	"sort_order" integer NOT NULL,
	CONSTRAINT "profile_fields_key_unique" UNIQUE("key"),
	CONSTRAINT "profile_fields_kind" CHECK ("profile_fields"."kind" in ('short-text', 'paragraph', 'date', 'choice')),
	CONSTRAINT "profile_fields_visibility" CHECK ("profile_fields"."visibility" in ('everyone', 'some', 'officers', 'private')),
	CONSTRAINT "profile_fields_who_decides" CHECK ("profile_fields"."who_decides" in ('chapter', 'member')),
	CONSTRAINT "profile_fields_who_edits" CHECK ("profile_fields"."who_edits" in ('member-and-officers', 'only-officers', 'nobody'))
);
--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "apoonline_id" text;--> statement-breakpoint
ALTER TABLE "profile_answers" ADD CONSTRAINT "profile_answers_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_answers" ADD CONSTRAINT "profile_answers_field_id_profile_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."profile_fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "profile_answers_field_idx" ON "profile_answers" USING btree ("field_id");--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_apoonline_id_unique" UNIQUE("apoonline_id");--> statement-breakpoint
INSERT INTO "profile_fields" ("key", "name", "kind", "visibility", "who_decides", "who_edits", "ask_during_onboarding", "sort_order") VALUES
	('name', 'Name', 'short-text', 'everyone', 'chapter', 'member-and-officers', true, 0),
	('pronouns', 'Pronouns', 'short-text', 'everyone', 'member', 'member-and-officers', false, 1),
	('phone', 'Contact phone', 'short-text', 'everyone', 'chapter', 'member-and-officers', true, 2),
	('email', 'Contact email', 'short-text', 'everyone', 'chapter', 'member-and-officers', true, 3),
	('birthday', 'Birthday', 'date', 'everyone', 'member', 'member-and-officers', false, 4),
	('birth-year', 'Birth year', 'short-text', 'private', 'member', 'member-and-officers', false, 5),
	('home-address', 'Home address', 'paragraph', 'private', 'member', 'member-and-officers', false, 6),
	('national-id', 'National ID', 'short-text', 'officers', 'chapter', 'member-and-officers', false, 7),
	('graduation-class', 'Graduation class', 'choice', 'everyone', 'member', 'member-and-officers', false, 8),
	('nickname', 'Nickname', 'short-text', 'everyone', 'member', 'member-and-officers', false, 9),
	('suffix', 'Suffix', 'short-text', 'everyone', 'member', 'member-and-officers', false, 10),
	('maiden-name', 'Maiden name', 'short-text', 'officers', 'member', 'member-and-officers', false, 11),
	('chapter-id-number', 'Chapter ID number', 'short-text', 'officers', 'chapter', 'member-and-officers', false, 12),
	('registered-on-apoonline', 'Registered on APOonline', 'date', 'officers', 'chapter', 'nobody', false, 13),
	('last-signed-in-apoonline', 'Last signed in to APOonline', 'date', 'officers', 'chapter', 'nobody', false, 14);
