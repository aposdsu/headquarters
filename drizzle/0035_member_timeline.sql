-- A shared database may already hold these from an earlier, differently dated
-- copy of this migration, so every statement is safe to run again.
CREATE TABLE IF NOT EXISTS "member_notes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"member_id" uuid NOT NULL,
	"author_id" uuid,
	"noted_on" date NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "member_account_types" ADD COLUMN IF NOT EXISTS "changed_on" date;--> statement-breakpoint
ALTER TABLE "member_notes" DROP CONSTRAINT IF EXISTS "member_notes_member_id_members_id_fk";--> statement-breakpoint
ALTER TABLE "member_notes" ADD CONSTRAINT "member_notes_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_notes" DROP CONSTRAINT IF EXISTS "member_notes_author_id_members_id_fk";--> statement-breakpoint
ALTER TABLE "member_notes" ADD CONSTRAINT "member_notes_author_id_members_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "member_notes_member_idx" ON "member_notes" USING btree ("member_id");