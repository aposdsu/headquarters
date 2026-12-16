CREATE TABLE "officer_table_views" (
	"member_id" uuid PRIMARY KEY NOT NULL,
	"columns" jsonb,
	"rows_per_page" text,
	"filters" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "last_signed_in_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "officer_table_views" ADD CONSTRAINT "officer_table_views_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
UPDATE "user" SET "last_signed_in_at" = (SELECT max("created_at") FROM "session" WHERE "session"."user_id" = "user"."id");
