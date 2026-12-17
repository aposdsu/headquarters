CREATE TABLE "announcements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"posted_by" uuid NOT NULL,
	"text" text NOT NULL,
	"image_file_id" uuid,
	"image_description" text,
	"audience" jsonb NOT NULL,
	"priority" text DEFAULT 'standard' NOT NULL,
	"card_links" text[] DEFAULT '{}' NOT NULL,
	"post_at" timestamp with time zone,
	"posted_at" timestamp with time zone,
	"edited_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "announcements_priority" CHECK ("announcements"."priority" in ('standard', 'important'))
);
--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_posted_by_members_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_image_file_id_stored_files_id_fk" FOREIGN KEY ("image_file_id") REFERENCES "public"."stored_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "announcements_posted_idx" ON "announcements" USING btree ("posted_at");