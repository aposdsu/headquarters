-- "Assign roles" is new: it now decides who gives or takes away a role, which
-- "Change permissions" used to. So nobody loses a power they have today, it goes
-- to every role that has "Change permissions", to every position that has it
-- added as an override, and to the executive board's starter role, which
-- nothing marks but its name.
--
-- To undo: DELETE FROM "role_permissions" WHERE "permission" = 'assign-roles';
-- DELETE FROM "position_overrides" WHERE "permission" = 'assign-roles'; then
-- go back to the code before this change. Roles that were only given it here
-- lose nothing else.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT "role_id", 'assign-roles' FROM "role_permissions"
WHERE "permission" = 'change-permissions'
UNION
SELECT "id", 'assign-roles' FROM "roles" WHERE "name" = 'Executive board'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "position_overrides" ("position_id", "permission", "effect", "set_by_member_id", "set_at")
SELECT "position_id", 'assign-roles', 'add', "set_by_member_id", "set_at"
FROM "position_overrides" o
WHERE o."permission" = 'change-permissions' AND o."effect" = 'add'
  AND NOT EXISTS (
    SELECT 1 FROM "position_overrides" n
    WHERE n."position_id" = o."position_id" AND n."permission" = 'assign-roles'
  );
