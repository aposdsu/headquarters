CREATE TABLE "blog_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer NOT NULL,
	CONSTRAINT "blog_categories_name_length" CHECK (char_length("blog_categories"."name") between 1 and 24)
);
--> statement-breakpoint
CREATE TABLE "blog_comment_likes" (
	"comment_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blog_comment_likes_comment_id_member_id_pk" PRIMARY KEY("comment_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "blog_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"post_id" uuid NOT NULL,
	"parent_id" uuid,
	"author_member_id" uuid NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blog_comments_text_length" CHECK (char_length("blog_comments"."text") between 1 and 2000)
);
--> statement-breakpoint
CREATE TABLE "blog_likes" (
	"post_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blog_likes_post_id_member_id_pk" PRIMARY KEY("post_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "blog_post_categories" (
	"post_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	CONSTRAINT "blog_post_categories_post_id_category_id_pk" PRIMARY KEY("post_id","category_id")
);
--> statement-breakpoint
CREATE TABLE "blog_post_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"post_id" uuid NOT NULL,
	"saved_by_member_id" uuid NOT NULL,
	"fields" jsonb NOT NULL,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "blog_post_views" (
	"post_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"viewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blog_post_views_post_id_member_id_pk" PRIMARY KEY("post_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "blog_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"author_member_id" uuid NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"slug" text,
	"cover_file_id" uuid,
	"cover_description" text DEFAULT '' NOT NULL,
	"excerpt" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"tags" text[] DEFAULT '{}' NOT NULL,
	"readers" text DEFAULT 'members' NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"meta_description" text,
	"sharing_image_file_id" uuid,
	"publish_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"edited_at" timestamp with time zone,
	"featured_at" timestamp with time zone,
	"comments_off" boolean DEFAULT false NOT NULL,
	"sent_back_at" timestamp with time zone,
	"sent_back_by_member_id" uuid,
	"sent_back_note" text,
	"pending_edit" jsonb,
	"pending_submitted_at" timestamp with time zone,
	"public_images" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blog_posts_readers" CHECK ("blog_posts"."readers" in ('members', 'public')),
	CONSTRAINT "blog_posts_state" CHECK ("blog_posts"."state" in ('draft', 'submitted', 'scheduled', 'published')),
	CONSTRAINT "blog_posts_published_has_time" CHECK (("blog_posts"."state" = 'published') = ("blog_posts"."published_at" is not null)),
	CONSTRAINT "blog_posts_published_has_slug" CHECK ("blog_posts"."state" <> 'published' or "blog_posts"."slug" is not null),
	CONSTRAINT "blog_posts_scheduled_has_time" CHECK ("blog_posts"."state" <> 'scheduled' or "blog_posts"."publish_at" is not null),
	CONSTRAINT "blog_posts_featured_published" CHECK ("blog_posts"."featured_at" is null or "blog_posts"."state" = 'published'),
	CONSTRAINT "blog_posts_pending_published" CHECK ("blog_posts"."pending_edit" is null or "blog_posts"."state" in ('scheduled', 'published')),
	CONSTRAINT "blog_posts_pending_submitted" CHECK ("blog_posts"."pending_submitted_at" is null or "blog_posts"."pending_edit" is not null),
	CONSTRAINT "blog_posts_sent_back_all_or_none" CHECK (num_nulls("blog_posts"."sent_back_at", "blog_posts"."sent_back_by_member_id", "blog_posts"."sent_back_note") in (0, 3)),
	CONSTRAINT "blog_posts_tags_count" CHECK (cardinality("blog_posts"."tags") <= 8),
	CONSTRAINT "blog_posts_meta_description_length" CHECK (char_length("blog_posts"."meta_description") <= 160)
);
--> statement-breakpoint
ALTER TABLE "blog_comment_likes" ADD CONSTRAINT "blog_comment_likes_comment_id_blog_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."blog_comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blog_comment_likes" ADD CONSTRAINT "blog_comment_likes_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blog_comments" ADD CONSTRAINT "blog_comments_post_id_blog_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."blog_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blog_comments" ADD CONSTRAINT "blog_comments_parent_id_blog_comments_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."blog_comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blog_comments" ADD CONSTRAINT "blog_comments_author_member_id_members_id_fk" FOREIGN KEY ("author_member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blog_likes" ADD CONSTRAINT "blog_likes_post_id_blog_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."blog_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blog_likes" ADD CONSTRAINT "blog_likes_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blog_post_categories" ADD CONSTRAINT "blog_post_categories_post_id_blog_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."blog_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blog_post_categories" ADD CONSTRAINT "blog_post_categories_category_id_blog_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."blog_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blog_post_versions" ADD CONSTRAINT "blog_post_versions_post_id_blog_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."blog_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blog_post_versions" ADD CONSTRAINT "blog_post_versions_saved_by_member_id_members_id_fk" FOREIGN KEY ("saved_by_member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blog_post_views" ADD CONSTRAINT "blog_post_views_post_id_blog_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."blog_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blog_post_views" ADD CONSTRAINT "blog_post_views_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blog_posts" ADD CONSTRAINT "blog_posts_author_member_id_members_id_fk" FOREIGN KEY ("author_member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blog_posts" ADD CONSTRAINT "blog_posts_cover_file_id_stored_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."stored_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blog_posts" ADD CONSTRAINT "blog_posts_sharing_image_file_id_stored_files_id_fk" FOREIGN KEY ("sharing_image_file_id") REFERENCES "public"."stored_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blog_posts" ADD CONSTRAINT "blog_posts_sent_back_by_member_id_members_id_fk" FOREIGN KEY ("sent_back_by_member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "blog_categories_name_unique" ON "blog_categories" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "blog_comment_likes_member_idx" ON "blog_comment_likes" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "blog_comments_post_idx" ON "blog_comments" USING btree ("post_id","created_at");--> statement-breakpoint
CREATE INDEX "blog_comments_parent_idx" ON "blog_comments" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "blog_comments_author_idx" ON "blog_comments" USING btree ("author_member_id");--> statement-breakpoint
CREATE INDEX "blog_likes_member_idx" ON "blog_likes" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "blog_post_categories_category_idx" ON "blog_post_categories" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "blog_post_versions_post_idx" ON "blog_post_versions" USING btree ("post_id","saved_at");--> statement-breakpoint
CREATE INDEX "blog_post_versions_saved_by_idx" ON "blog_post_versions" USING btree ("saved_by_member_id");--> statement-breakpoint
CREATE INDEX "blog_post_versions_saved_at_idx" ON "blog_post_versions" USING btree ("saved_at");--> statement-breakpoint
CREATE INDEX "blog_post_views_member_idx" ON "blog_post_views" USING btree ("member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "blog_posts_slug_unique" ON "blog_posts" USING btree ("slug") WHERE "blog_posts"."state" = 'published';--> statement-breakpoint
CREATE UNIQUE INDEX "blog_posts_one_featured" ON "blog_posts" USING btree ((true)) WHERE "blog_posts"."featured_at" is not null;--> statement-breakpoint
CREATE INDEX "blog_posts_published_idx" ON "blog_posts" USING btree ("published_at","id");--> statement-breakpoint
CREATE INDEX "blog_posts_author_idx" ON "blog_posts" USING btree ("author_member_id");--> statement-breakpoint
CREATE INDEX "blog_posts_tags_idx" ON "blog_posts" USING gin ("tags");--> statement-breakpoint
CREATE INDEX "blog_posts_cover_idx" ON "blog_posts" USING btree ("cover_file_id");--> statement-breakpoint
CREATE INDEX "blog_posts_sharing_image_idx" ON "blog_posts" USING btree ("sharing_image_file_id");--> statement-breakpoint
CREATE INDEX "blog_posts_sent_back_by_idx" ON "blog_posts" USING btree ("sent_back_by_member_id");--> statement-breakpoint
-- The categories a chapter starts with.
INSERT INTO "blog_categories" ("name", "sort_order")
VALUES ('Recap', 1), ('Service', 2), ('Fellowship', 3), ('Spotlight', 4);
--> statement-breakpoint
-- New chapters' executive board role starts with Publish blog posts; this
-- gives it to the one an existing chapter's setup made. Nothing marks that
-- role but its name.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT "id", 'publish-blog-posts' FROM "roles" WHERE "name" = 'Executive board'
ON CONFLICT DO NOTHING;
