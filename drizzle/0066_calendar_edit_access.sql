-- Calendars made, and roles given Create events, since calendar editors were
-- first filled in get their editors too, so nobody loses edit access. The
-- starter Chair role never does: chairs edit their events only when the
-- chapter lets them.
INSERT INTO "calendar_editors" ("calendar_id", "role_id")
SELECT "calendars"."id", "role_permissions"."role_id"
FROM "calendars" CROSS JOIN "role_permissions"
WHERE "role_permissions"."permission" = 'create-events'
  AND "calendars"."subscribed_google_id" IS NULL
  AND "role_permissions"."role_id" NOT IN (
    SELECT "id" FROM "roles"
    WHERE "id"::text = (SELECT "value" FROM "chapter_settings" WHERE "name" = 'chairRoleId')
      OR (
        NOT EXISTS (SELECT 1 FROM "chapter_settings" WHERE "name" = 'chairRoleId')
        AND "name" = 'Chair'
      )
  )
  AND NOT EXISTS (
    SELECT 1 FROM "calendar_editors" AS "had"
    WHERE "had"."calendar_id" = "calendars"."id"
      AND "had"."role_id" = "role_permissions"."role_id"
  );
--> statement-breakpoint
-- The starter Event organiser role and the Executive board role setup made
-- hold Edit all calendars by default, so while they still hold Create events
-- they keep reaching every calendar, including ones made later.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT "role_permissions"."role_id", 'edit-all-calendars'
FROM "role_permissions" JOIN "roles" ON "roles"."id" = "role_permissions"."role_id"
WHERE "role_permissions"."permission" = 'create-events'
  AND "roles"."name" IN ('Event organiser', 'Executive board')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Each calendar's editors replace the chapter-wide Create events.
DELETE FROM "role_permissions" WHERE "permission" = 'create-events';
--> statement-breakpoint
-- Calendars that already share a name (any case) keep it once, a
-- requirement's first, and the others gain " (2)", " (3)" and so on.
UPDATE "calendars" SET "name" = "calendars"."name" || ' (' || "same"."n" || ')'
FROM (
  SELECT "id", row_number() OVER (
    PARTITION BY lower("name")
    ORDER BY "requirement_id" IS NULL, "created_at", "id"
  ) AS "n"
  FROM "calendars"
) AS "same"
WHERE "same"."id" = "calendars"."id" AND "same"."n" > 1;
--> statement-breakpoint
CREATE UNIQUE INDEX "calendars_name_unique" ON "calendars" USING btree (lower("name"));
