ALTER TABLE "members" DROP CONSTRAINT IF EXISTS "members_apoonline_id_unique";--> statement-breakpoint
ALTER TABLE "members" DROP COLUMN IF EXISTS "apoonline_id";
