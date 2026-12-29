CREATE TABLE "position_terms" (
	"position_id" uuid NOT NULL,
	"term_id" uuid NOT NULL,
	"name" text NOT NULL,
	"group_id" uuid NOT NULL,
	"group_name" text NOT NULL,
	"officers" boolean NOT NULL,
	CONSTRAINT "position_terms_position_id_term_id_pk" PRIMARY KEY("position_id","term_id")
);
--> statement-breakpoint
CREATE TABLE "position_undos" (
	"position_id" uuid PRIMARY KEY NOT NULL,
	"by_member_id" uuid NOT NULL,
	"until" timestamp with time zone NOT NULL,
	"removed" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "calendar_audiences" DROP CONSTRAINT "calendar_audiences_one";--> statement-breakpoint
ALTER TABLE "calendar_audiences" ADD COLUMN "nobody" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "position_holders" ADD COLUMN "record_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "positions" ADD COLUMN "disabled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ended_position_holdings" ADD COLUMN "position_disabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "position_terms" ADD CONSTRAINT "position_terms_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_terms" ADD CONSTRAINT "position_terms_term_id_terms_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."terms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_terms" ADD CONSTRAINT "position_terms_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_undos" ADD CONSTRAINT "position_undos_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_undos" ADD CONSTRAINT "position_undos_by_member_id_members_id_fk" FOREIGN KEY ("by_member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "position_terms_term_idx" ON "position_terms" USING btree ("term_id");--> statement-breakpoint
ALTER TABLE "calendar_audiences" ADD CONSTRAINT "calendar_audiences_one" CHECK (num_nonnulls("calendar_audiences"."account_type_id", "calendar_audiences"."group_id", "calendar_audiences"."position_id", "calendar_audiences"."member_id") = case when "calendar_audiences"."nobody" then 0 else 1 end);--> statement-breakpoint
ALTER TABLE "positions" ADD CONSTRAINT "positions_disabled_is_gone" CHECK ("positions"."disabled_at" is null or "positions"."deleted_at" is not null);--> statement-breakpoint
-- A position deleted before this that anyone has held becomes disabled, so its
-- history shows and it can be enabled. One nobody ever held stays deleted.
UPDATE "positions" SET "disabled_at" = "deleted_at"
WHERE "deleted_at" IS NOT NULL AND (
	EXISTS (SELECT 1 FROM "position_holders" h WHERE h."position_id" = "positions"."id")
	OR EXISTS (SELECT 1 FROM "ended_position_holdings" e WHERE e."position_id" = "positions"."id")
);--> statement-breakpoint
-- Whoever held one when it was deleted still has a row for that term, and for
-- later ones, which enabling it would make count again. They had it until the
-- day it was deleted, or until a hand-over finished; next term's only since one.
WITH gone AS (
	SELECT h."position_id", h."member_id", h."held_from", t."id" AS "term_id", t."starts_on", t."ends_on",
		(p."disabled_at" AT TIME ZONE z."tz")::date AS "day",
		z."tz"
	FROM "position_holders" h
	JOIN "positions" p ON p."id" = h."position_id" AND p."disabled_at" IS NOT NULL
	JOIN "terms" t ON t."id" = h."term_id"
	CROSS JOIN (SELECT coalesce((SELECT nullif(trim("value"), '') FROM "chapter_settings" WHERE "name" = 'timeZone'), 'UTC') AS "tz") z
	WHERE t."ends_on" >= (p."disabled_at" AT TIME ZONE z."tz")::date
), held AS (
	SELECT g."position_id", g."member_id", g."term_id", g."held_from",
		least(g."day", coalesce((o."completed_at" AT TIME ZONE g."tz")::date, g."day")) AS "ended_on"
	FROM gone g
	LEFT JOIN "position_transitions" o ON o."position_id" = g."position_id"
		AND o."from_term_id" = g."term_id" AND o."completed_at" IS NOT NULL
		AND NOT EXISTS (
			SELECT 1 FROM "position_holders" s
			WHERE s."position_id" = g."position_id" AND s."member_id" = g."member_id" AND s."term_id" = o."to_term_id"
		)
	WHERE g."starts_on" <= g."day"
	UNION ALL
	SELECT g."position_id", g."member_id", o."from_term_id",
		greatest(g."held_from", (o."completed_at" AT TIME ZONE g."tz")::date),
		least(g."day", f."ends_on")
	FROM gone g
	JOIN "position_transitions" o ON o."position_id" = g."position_id"
		AND o."to_term_id" = g."term_id" AND o."completed_at" IS NOT NULL
	JOIN "terms" f ON f."id" = o."from_term_id"
	WHERE g."starts_on" > g."day" AND NOT EXISTS (
		SELECT 1 FROM "position_holders" s
		WHERE s."position_id" = g."position_id" AND s."member_id" = g."member_id" AND s."term_id" = o."from_term_id"
	)
)
INSERT INTO "ended_position_holdings" ("position_id", "member_id", "term_id", "held_from", "ended_on", "position_disabled")
SELECT "position_id", "member_id", "term_id", "held_from", "ended_on", true FROM held
WHERE "held_from" IS NULL OR "held_from" <= "ended_on";--> statement-breakpoint
DELETE FROM "position_holders" h USING "positions" p, "terms" t
WHERE p."id" = h."position_id" AND p."disabled_at" IS NOT NULL AND t."id" = h."term_id"
	AND t."ends_on" >= (p."disabled_at" AT TIME ZONE coalesce((SELECT nullif(trim("value"), '') FROM "chapter_settings" WHERE "name" = 'timeZone'), 'UTC'))::date;
