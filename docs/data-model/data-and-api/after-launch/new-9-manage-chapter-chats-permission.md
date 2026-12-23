# HQ's data model: Data and API: #new-9 The "Manage chapter chats" permission (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #new-9 The "Manage chapter chats" permission (switch `messages`)

- **HQ tables:** none new. **Rows written:** `role_permissions` for the existing Executive board role, in a migration, the way "Publish blog posts" was added (nothing marks that role but its name).
- **Permission:** `manage-chapter-chats`, default holder `executive-board`.
- **Tests that list every permission** change, by the test author: `setup-checklist.test.ts` and `setup-checklist.alone.spec.ts`.
- **Files and areas:** `server/permissions/list.ts`, `drizzle/` (one migration), the Permissions page, `server/setup.ts` if its words name the role's permissions.
