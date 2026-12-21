# HQ's data model: Data and API: milestone 1

Part of [HQ's data model](../data-model.md).

### Data and API: milestone 1

#### #417 Setup makes the starter Chair role (switch `chapter-setup`)

- **Tables read:** `chapter_settings` (the setup-finished row, `chairRoleId`), `roles`.
- **Tables added:** none. Writes `roles`, `role_permissions` and the chapter setting key `chairRoleId`.
- **Server functions:** one step in `server/actions/setup.ts` saves the starter Chair role, granted to nobody. Every database already has a role named "Chair", made by an earlier migration with Create events, Create tasks and Post announcements, so making another would give "Chair 2". When `chairRoleId` is unset, the step takes the role named "Chair" and removes Create events from it. With no role of that name, it makes Chair with `newRole` and `defaultPermissions("chair")` (Create tasks and Post announcements). Then it writes `chairRoleId`. `setup.finish` runs it in the same transaction. The seed writes `chairRoleId` for its Chair role.
- **A chapter already set up:** `scripts/migrate.ts`, which Vercel runs before every build, runs one idempotent step after the migrations (`addChairRoleAsSystemAdmin`, action `setup.add-chair-role`), so production and the development database get it without anyone signing in. In one transaction, when setup has finished and `chairRoleId` is unset, it runs the same step and writes one audit entry by the system admin ("Added the starter Chair role"). Once the key is set it changes nothing, even if an admin later deletes the role. It isn't a migration, so the squash doesn't touch it; the launch check removes it once every database has the key.
- **Queries:** `chairRoleId(db)` in `server/setup.ts`, returning the id or null (unset, or the role deleted).
- **Routes:** none.

#### #423 One rule for who can close an event (no switch)

- **Tables read:** `events` (`organiser_member_id`, `closed_by_member_id`), `event_chairs`.
- **Tables added:** none.
- **Server functions:** none.
- **Queries** (`server/closing.ts`): `canCloseEvent(access, event)`: the organiser, a chair, or anyone with close-events; check-in's `canRunCheckIn` calls it. `canApproveClose(access, event)`: the organiser or anyone with close-events, and never the person in `closed_by_member_id`. It's a separate rule, so a chair without close-events can close an event but can't approve it.
- **Routes:** none.

#### #444 Update members in bulk by importing HQ's member export (switch `invitations`, as the APOonline import)

Officers fill in missing sign-in emails, or fix other details, by downloading HQ's member list, editing it in a spreadsheet and importing it back (Kingsley, 2026-12-17). HQ never asks members for an email, because a member without one can't sign in.

- **Tables read:** `members`, `profile_answers`, `invitations`, `audit_log`.
- **Tables added:** none.
- **Server functions:** a members-import action next to `server/actions/import-people.ts` · manage-the-roster: a preview step that reads the file, matches rows by HQ ID (never by name) and returns every change row by row, flagging a changed sign-in email for a member who has signed in, without saving; and a confirm step that applies them in one transaction with one audit entry, queues the invitation for a member who gained an email, and skips and lists unknown IDs and fields the importer may not edit. Importing the same file twice finds no differences and writes nothing. It never adds a member.
- **Queries:** the members CSV download (`server/members/`) gains the HQ ID column. It's `members.download({ memberIds?, columns? })` · download-csvs, and someone who can open the officer table.
- **Rules:** an empty cell leaves what HQ has. Positions, PNM class and names are never changed from the file. A sign-in email or a member's email needs the same permission as changing it for one member (Force a password reset, or Edit member details).
- **Routes:** `/members/update` ("Update members from HQ's list" in Membership's Import menu), beside the APOonline import at `/members/import`.
