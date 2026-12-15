ALTER TABLE "groups" DROP CONSTRAINT "groups_name_unique";--> statement-breakpoint
DROP INDEX "positions_name_in_group";--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "positions" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "groups_name_unique" ON "groups" USING btree ("name") WHERE "groups"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "positions_name_in_group" ON "positions" USING btree ("group_id","name") WHERE "positions"."deleted_at" is null;