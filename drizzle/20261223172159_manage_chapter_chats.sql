-- "Manage chapter chats" is new, and the executive board's starter role has it
-- to start: this gives it to the one an existing chapter's setup made. Nothing
-- marks that role but its name. Nothing uses the permission until private
-- messages are switched on, and HQ doesn't show it before then.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT "id", 'manage-chapter-chats' FROM "roles" WHERE "name" = 'Executive board'
ON CONFLICT DO NOTHING;
