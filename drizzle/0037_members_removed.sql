ALTER TABLE "members" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "removed_by_member_id" uuid;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_removed_by_member_id_members_id_fk" FOREIGN KEY ("removed_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;