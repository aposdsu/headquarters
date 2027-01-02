CREATE TABLE "calendar_suggesters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"calendar_id" uuid NOT NULL,
	"account_type_id" uuid,
	"group_id" uuid,
	"position_id" uuid,
	CONSTRAINT "calendar_suggesters_one" CHECK (num_nonnulls("calendar_suggesters"."account_type_id", "calendar_suggesters"."group_id", "calendar_suggesters"."position_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "calendar_suggesters" ADD CONSTRAINT "calendar_suggesters_calendar_id_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."calendars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_suggesters" ADD CONSTRAINT "calendar_suggesters_account_type_id_account_types_id_fk" FOREIGN KEY ("account_type_id") REFERENCES "public"."account_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_suggesters" ADD CONSTRAINT "calendar_suggesters_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_suggesters" ADD CONSTRAINT "calendar_suggesters_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."positions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_suggesters_who" ON "calendar_suggesters" USING btree ("calendar_id",coalesce("account_type_id", "group_id", "position_id"));
--> statement-breakpoint
-- Two old cases have no per-calendar equivalent, so stop and say so rather than
-- drop them silently: the permission given to one named member, and a position
-- that had it taken away.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "grants" g
    JOIN "terms" t ON t."id" = g."term_id" AND current_date BETWEEN t."starts_on" AND t."ends_on"
    JOIN "role_permissions" rp ON rp."role_id" = g."role_id" AND rp."permission" = 'suggest-events'
    WHERE g."member_id" IS NOT NULL AND g."needs_approval" = false
  ) THEN
    RAISE EXCEPTION 'Cannot move suggesting to calendars: a member was given "Suggest events" by name. Give them a group, position or account type that can suggest, then remove the grant.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "position_overrides" po
    WHERE po."permission" = 'suggest-events' AND po."effect" = 'take-away'
  ) THEN
    RAISE EXCEPTION 'Cannot move suggesting to calendars: a position has "Suggest events" taken away. Remove that override first.';
  END IF;
END $$;--> statement-breakpoint
-- Suggesting used to be one permission for the whole chapter. Anyone who holds
-- it today through an account type, group or position (by a grant in today's
-- term, or a position's added permission) can now suggest on every calendar
-- that members can suggest on, and suggesting is on if anyone had it.
INSERT INTO "calendar_suggesters" ("calendar_id", "account_type_id", "group_id", "position_id")
SELECT DISTINCT c."id", g."account_type_id", g."group_id", g."position_id"
FROM "grants" g
JOIN "terms" t ON t."id" = g."term_id" AND current_date BETWEEN t."starts_on" AND t."ends_on"
JOIN "role_permissions" rp ON rp."role_id" = g."role_id" AND rp."permission" = 'suggest-events'
CROSS JOIN "calendars" c
WHERE c."subscribed_google_id" IS NULL
  AND g."needs_approval" = false
  AND num_nonnulls(g."account_type_id", g."group_id", g."position_id") = 1
UNION
SELECT DISTINCT c."id", NULL::uuid, NULL::uuid, po."position_id"
FROM "position_overrides" po
CROSS JOIN "calendars" c
WHERE po."permission" = 'suggest-events'
  AND po."effect" = 'add'
  AND c."subscribed_google_id" IS NULL;--> statement-breakpoint
INSERT INTO "chapter_settings" ("name", "value")
SELECT 'suggestingEvents', 'true'
WHERE EXISTS (
  SELECT 1 FROM "grants" g
  JOIN "role_permissions" rp ON rp."role_id" = g."role_id" AND rp."permission" = 'suggest-events'
)
OR EXISTS (
  SELECT 1 FROM "position_overrides" po
  WHERE po."permission" = 'suggest-events' AND po."effect" = 'add'
)
ON CONFLICT ("name") DO UPDATE SET "value" = 'true';--> statement-breakpoint
DELETE FROM "position_overrides" WHERE "permission" = 'suggest-events';--> statement-breakpoint
DELETE FROM "role_permissions" WHERE "permission" = 'suggest-events';
