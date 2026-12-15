ALTER TABLE "grants" ADD CONSTRAINT "grants_once" UNIQUE NULLS NOT DISTINCT("role_id","term_id","group_id","position_id","account_type_id","member_id");--> statement-breakpoint
-- HQ's starter roles, written by hand: Event organiser and Chair, holding the
-- permissions server/permissions/list.ts gives them by default. A chapter
-- that already made a role with one of these names keeps its own.
INSERT INTO "roles" ("name") VALUES ('Event organiser'), ('Chair') ON CONFLICT ("name") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT "roles"."id", "starter"."permission" FROM "roles"
JOIN (VALUES ('Event organiser', 'create-events'), ('Chair', 'create-events'), ('Chair', 'create-tasks'), ('Chair', 'post-announcements')) AS "starter" ("role", "permission") ON "starter"."role" = "roles"."name"
WHERE NOT EXISTS (SELECT 1 FROM "role_permissions" WHERE "role_permissions"."role_id" = "roles"."id")
ON CONFLICT DO NOTHING;
