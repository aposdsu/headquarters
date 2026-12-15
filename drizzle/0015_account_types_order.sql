ALTER TABLE "account_types" DROP CONSTRAINT "account_types_name_unique";--> statement-breakpoint
ALTER TABLE "account_types" ADD COLUMN "plural_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "account_types" ADD COLUMN "sort_order" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "account_types" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
-- Existing types get a plural ("Active" becomes "Actives") and a place by name; an admin can change both.
UPDATE "account_types" SET "plural_name" = "name" || 's', "sort_order" = "ranked"."place" FROM (SELECT "id", (row_number() OVER (ORDER BY "name"))::integer AS "place" FROM "account_types") AS "ranked" WHERE "account_types"."id" = "ranked"."id";--> statement-breakpoint
CREATE UNIQUE INDEX "account_types_name_unique" ON "account_types" USING btree ("name") WHERE "account_types"."deleted_at" is null;