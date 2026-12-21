# HQ's data model: Data and API: #417 Setup makes the starter Chair role (switch `chapter-setup`)

Part of [HQ's data model](../../../data-model.md).

#### #417 Setup makes the starter Chair role (switch `chapter-setup`)

- **Tables read:** `chapter_settings` (the setup-finished row, `chairRoleId`), `roles`.
- **Tables added:** none. Writes `roles`, `role_permissions` and the chapter setting key `chairRoleId`.
- **Server functions:** one step in `server/actions/setup.ts` saves the starter Chair role, granted to nobody. Every database already has a role named "Chair", made by an earlier migration with Create events, Create tasks and Post announcements, so making another would give "Chair 2". When `chairRoleId` is unset, the step takes the role named "Chair" and removes Create events from it. With no role of that name, it makes Chair with `newRole` and `defaultPermissions("chair")` (Create tasks and Post announcements). Then it writes `chairRoleId`. `setup.finish` runs it in the same transaction. The seed writes `chairRoleId` for its Chair role.
- **A chapter already set up:** `scripts/migrate.ts`, which Vercel runs before every build, runs one idempotent step after the migrations (`addChairRoleAsSystemAdmin`, action `setup.add-chair-role`), so production and the development database get it without anyone signing in. In one transaction, when setup has finished and `chairRoleId` is unset, it runs the same step and writes one audit entry by the system admin ("Added the starter Chair role"). Once the key is set it changes nothing, even if an admin later deletes the role. It isn't a migration, so the squash doesn't touch it; the launch check removes it once every database has the key.
- **Queries:** `chairRoleId(db)` in `server/setup.ts`, returning the id or null (unset, or the role deleted).
- **Routes:** none.
