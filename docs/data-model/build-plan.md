# HQ's data model: Build plan

Part of [HQ's data model](../data-model.md).

## Build plan

How the rest of HQ is built. `docs/adr/0018-build-order-before-launch.md` records why. Milestone 1 holds the foundation (this doc, the schema pull request and the enabler tickets); every feature ticket after it is a vertical slice on that schema.

### Stage 1: the schema pull request

One pull request, in milestone 1 under the Foundation epic, builds every table, column, constraint and index the [Data and API sections](data-and-api/milestone-1/) add, in one migration. It holds a migration test (the migration applies to a database migrated from the previous `main`, and to an empty one) and integrity tests for every constraint it adds: each check refuses a bad row, each unique index refuses a duplicate, each foreign key's `on delete` does what the design says. It has no server functions, pages, menu entries or feature switches; tables nobody uses yet stay empty.

| Area | Adds |
|---|---|
| Events and calendars | `event_attendance_decisions`; `events.closed_by_member_id`, `events.guest_answers_read_at`, `events.link_id`, `events.reminder`, `events.close_approved_by_member_id`, `events.close_approved_at` and `events.offers_typed_code`; the waiting-to-close index; `event_chair_credits`; `calendar_editors`, filled so every calendar's editors are the roles holding Create events today, except the starter Chair role; `credits.event_id` and `credits.source`; `event_check_ins` photo and typed methods; `event_guests`, `event_waitlist`, `event_links`, `event_cars`, `event_car_riders`, `event_minutes`; `calendar_audiences`, `calendars` subscribed columns, `subscribed_calendar_events` |
| Tasks, members and reports | `tasks.how` values 'transition', 'dues' and 'form'; `tasks.dues_term_id`, `tasks.delete_uploads`, `tasks.approver_member_id`; `task_form_sections`, `task_questions`, `task_submissions`; `position_transitions`; `member_preferences`; `saved_filters`; `saved_reports` |
| Money and store | the `dues_amounts` check relaxed to `cents` >= 0; `dues_payments.dues_term_id`, `fee_id` and `late_fee_term_id` (the charge a payment is for, at most one); `budgets` (with its two visibility flags), `budget_audiences`, `ledger_entries.budget_id`; `store_items`, `store_item_sizes`, `store_orders` |
| Notifications and files | `announcements` banner and pop-up columns, `announcement_dismissals`; `group_emails`, `group_email_audiences`; `push_subscriptions`; `shared_files.thumbnail_file_id`, `unavailable_at`, `checked_at`, `uploaded`, `slug`, `folder_id` and the starred-for-everyone columns; `shared_file_folders`, `shared_file_stars` |

- **Before it starts:** the open pull requests with tables (#395, #402, #404, #407) land first with their own migrations; the schema pull request treats their tables as existing.
- **Reviewed area by area:** its commits follow the areas above, one commit each, so a reviewer can read one area at a time. It splits into separate pull requests only if review truly can't cope, at the same lines, landed back to back.
- **The paused branches' tables** (`store_*` from `feat/131-chapter-store`, `event_cars` and `event_car_riders` from `feat/112-carpools`) are copied in as those branches built them. Those slices then drop their own migration and reuse the rest of their branch.
- **Chapter setting keys** (`progressSoFar`, `venmoAccount`, the waiting-list keys, `sharedFileUploadFolderId`, `closeTaskTo`, `closeNeedsApproval`) are code, not schema: each comes with its slice. The event rules (`chairsCanEditEvents`, `cancelAfterStart`, `chairCredit`, `waitlistAskFirst`, `closeTaskTo`, `closeNeedsApproval`) sit on Chapter settings › Events (`/settings/chapter/events`, change-chapter-settings), as `DESIGN.md` lays it out: the first of their tickets to be built adds that page, and each later one adds its own rows to it.
- **Client answers:** seven of the answers of 2026-12-17 change tables, and each is its own commit here: each payment is for one charge (`dues_payments`), each event sets its reminder (`events.reminder`), closing can need a second approval (`events.close_approved_*`), edit access is per calendar (`calendar_editors`), chairs' extra credit is chosen per event (`event_chair_credits`), each event chooses whether to offer the typed check-in code (`events.offers_typed_code`), and whoever saves a report chooses whether it's shared (`saved_reports.shared`).
- **Hand-written SQL at the end of the migration:** an event already closed is approved at its close time, and each calendar that isn't subscribed gets a `calendar_editors` row for every role whose `role_permissions` include 'create-events', except the role named "Chair" (conflict 16).

### Stage 2: enabler tickets

The [shared pieces](shared-pieces.md#shared-pieces-build-each-once) not built yet, each a small ticket in milestone 1 under the Foundation epic, landed before the first slice that uses it.

| Enabler | What it builds | First real use |
|---|---|---|
| One audience resolver | `server/audience.ts` (shared piece A), answering who an audience reaches in a term and whether it reaches a member. An account type reaches the types that build on it. Moves events, free time, tasks and announcements onto it: tasks behave as today, and events, announcements and free time start including the types that build on the one picked. Permissions keep their own chain for roles. | #98, counting the events a member could sign up for |
| Member preferences | `server/preferences.ts` (names and their schemas) and `preferences.save` (shared piece G) | #137, the home page's block order |
| One link check | The check in `server/links/` (shared piece F) taking a shared file, an event file or a minutes Doc, so the daily check (#144) runs over all three | #145, linking minutes |
| Closing rules (#423) | `canCloseEvent` in `server/closing.ts`, which check-in's `canRunCheckIn` then calls (conflict 4), and `canApproveClose` beside it | #97, closing an event |

The rest are built already: feature gating (B), the member balance (C), task completion (E), chapter settings (H), side effects (I) and CSV downloads (J).

### Stage 3: each ticket as one slice

Each remaining ticket is one pull request holding its server functions, queries, pages and tests, built to its Data and API section below and behind its feature switch. It adds no migration. A slice that finds a missing or wrong column updates this doc and adds a small migration in the same pull request, under [the rule](../data-model.md#the-rule). The planned exceptions are #141, which moves saved filters out of `officer_table_views.filters` and then drops that column, [#579](data-and-api/milestone-4/579-suggested-events.md), which adds the suggestion columns to `events`, [#194](data-and-api/milestone-4/194-chapter-blog.md), which adds the [blog](blog.md) tables, the Calendars settings ticket's unique calendar name index (see its section), the contract migration that gives every older payment one charge (see [#439](data-and-api/milestone-3/439-record-a-payment-against-one-charge.md#439-record-a-payment-against-one-charge-switch-dues)), Edit access per calendar deleting the 'create-events' rows from `role_permissions`, Extra credit for chairs removing 'running' from `event_credits`, and #92 adding `position_transition_steps` (see their sections).

A ticket is ready to build only when its issue has a **Data and API** section matching its section here. Each section below is written to paste into its issue as it stands:

- **Tables read** and **Tables added:** the tables and columns the slice reads and writes. Everything it adds is in the schema pull request.
- **Server functions:** each action as `name(input) · permission → what it writes`. Inputs are zod objects; `id?` is the form's idempotency key. "In run" means permission `any-member` with the named check inside `run`. Every action writes its one audit entry.
- **Queries:** the reads its pages call, in `server/<area>.ts`, each filtering by what the member may see. Reads take `(db, access, ...)`.
- **Routes:** pages under `app/(app)/(shell)/` unless marked otherwise, and any route handler or job.

Feature switch names are the tickets' own. Notification kinds are from `server/notifications/kinds.ts`. Whenever this doc changes, the issues of the tickets it touches are checked against it the same day and their Data and API sections updated.

Work order is the roadmap's (milestone 1 first, then the earliest milestone), with these slices waiting for the one before them:

- #97 closing, before #101, #102, #111, #133's attendance notifications and #398.
- #121 before #122; #137 before #140; #139 before #144 and #190; #141 before #142; #147 before #148, #149 and #150; #154 and #155 are one slice; #133 before #146.
- #129 waits on #417 (setup makes the starter Chair role and writes `chairRoleId`).
- #120 waits on the Calendars settings ticket, whose calendar page holds its share screen. The seven [tickets to write](#tickets-to-write) wait as their table says.

Slices in different areas can run side by side, since none of them adds a migration.

### Stage 4: one squash before launch

The last step of milestone 4, in the launch check (#65), once every slice that launches has merged and no pull request with a migration is open:

1. Delete `drizzle/` and generate one baseline migration from `server/db/schema.ts` against an empty database (drizzle-kit's `generate`, the equivalent of Prisma's `migrate diff --from-empty`). Run drizzle-kit directly here, not `pnpm db:generate`: the baseline becomes the only numbered migration, `0000`, in a new `drizzle/meta/_journal.json`. `pnpm db:check` fails a journal that differs from main's and every migration of main's that's gone, so this pull request also has to let the check accept the squash, and set its last numbered migration to the baseline.
2. Add back by hand the SQL drizzle-kit doesn't generate. Today that's the `keep_testers_group` function and `groups_keep_testers` trigger from `0004_feature_switches.sql`; search every migration for `CREATE FUNCTION`, `CREATE TRIGGER`, `CREATE VIEW` and `CREATE EXTENSION` first.
3. Prove it: a database built from the baseline and one migrated through every old migration give the same `pg_dump --schema-only`, in CI.
4. Rehearse it on a restored copy of a backup first. Restore the latest backup into a scratch database with `scripts/backup/restore.sh`. Don't build the baseline there: its tables already exist. Mark the baseline applied on that scratch database the way step 5 will, then run `pnpm db:migrate` against it and confirm it applies nothing, which proves nothing re-runs `0000` on live tables. Compare it with an untouched restore of the same backup: `pg_dump --schema-only` must match, and `scripts/backup/row-counts.sql` must give the same counts for every table except `drizzle.__drizzle_migrations`, whose rows step 5 replaces. Step 5 doesn't run until this passes, and it is rerun if any migration lands after.
5. Mark the baseline applied on production and on the development database, in one transaction each: delete the old rows from `drizzle.__drizzle_migrations` and insert the baseline's hash and time, the same "resolve as applied" step Prisma documents. Nothing runs against the tables, and no data moves.

### After launch

Each new feature's data is designed in this doc before its tickets are written. Its migrations only add (a table, a nullable column, an index); removing or renaming is expand, migrate, contract over separate releases, so the code running in production always works with the schema in front of it. Migrations are never squashed again.

### Tickets to write

Features the brief, `GLOSSARY.md` and `DESIGN.md` put in launch that no open ticket builds. Each needs its issue written with the Data and API section below.

| Ticket | Milestone | Epic | Waits on |
|---|---|---|---|
| Calendars settings page and who can see each calendar | 2 | #17 Calendar | #404 (#119's views), the audience resolver enabler |
| Edit access per calendar | 2 | #17 Calendar | The Calendars settings ticket, whose calendar page holds the editors list |
| Extra credit for chairs | 2 | #16 Events and attendance | #97, whose closing writes the credit |
| Subscribed calendars | 2 | #17 Calendar | The Calendars settings ticket. The read-only Google permission was chosen on 2026-12-10 (Decisions needed, question 35); its switch goes on once HQ's calendar account has approved it. |
| Folders in shared files | 3 | #19 Telling people things and documents | #139 |
| Stars in shared files | 3 | #19 Telling people things and documents | Folders in shared files |
| Dues amounts inherit through "Builds on" | 3 | #18 Money | The schema pull request (the `dues_amounts` check); the Designer Agent's dues hint below |

#### Calendars settings page and who can see each calendar (switch `month-calendar`)

- **Tables read:** `calendars`, `requirements`, `events`, the audience tables.
- **Tables added:**
  - `calendar_audiences`: as `task_audiences` (`calendar_id` → calendars cascade; one of `account_type_id`, `group_id`, `position_id`, `member_id`). No rows means everyone in the chapter. "Executive board" is one row for the group with `is_executive_board`. A requirement's calendar never has rows.
  - A unique index on `lower(calendars.name)`, so requirement, chapter and subscribed calendars never share a name. This slice ships the friendly refusal in code (`requirements.create` and `.update` and the calendar actions refuse a name another calendar has: "There's already a calendar called ...") and no migration. The index itself goes in the edit-access-per-calendar migration (#442), the one migration of that wave. Before making it, that migration renames calendars that already share a name (ignoring case): a requirement's calendar keeps its name, then the oldest, and the others gain " (2)", " (3)" and so on.
- **Server functions** (`calendars.ts`, permission manage-calendars, feature `month-calendar`):
  - `calendars.create` gains `audience`; it inserts the rows and queues the Google calendar as public (everyone) or private (anything else).
  - `calendars.update({ calendarId, name, color, audience })` → renames and recolors in HQ and Google, replaces the audience rows, and when it goes from everyone to some people queues making the Google calendar and its events private.
  - `calendars.delete` gains `moveTo` (a chapter calendar, or null for each event's main requirement's calendar).
  - Reads `describeCalendarAudienceChange` (who loses it, and who of them is signed up for an upcoming event on it) and `describeCalendarDelete` (exists).
  - `requirements.create` and `requirements.update` (`requirements.ts`, permission set-requirements) refuse a name another calendar has, requirement, chapter or subscribed, with the message `calendars.create` gives ("There's already a calendar called ..."), since a requirement's calendar takes the requirement's name.
- **Queries:** `listCalendars(db)` in `server/calendars.ts`: the three boxes with upcoming event counts and who can see each. `canSeeCalendar(access, calendar)` through `server/audience.ts`; people with manage-calendars see every calendar. `canSeeEvent` checks the calendar first, so an event's own "Who can see it" only narrows it.
- **Routes:** `/settings/chapter/calendars`, `/settings/chapter/calendars/new`, `/settings/chapter/calendars/[id]`; #120's share dialog sits on the calendar's page.

#### Edit access per calendar (switch `events`)

Like sharing a Google calendar (Kingsley, 2026-12-17): editing a calendar covers creating, changing, cancelling and deleting every event on it, and replaces the chapter-wide "Create events" for events. An editor can give others edit access.

- **Tables read:** `calendars`, `calendar_editors`, `events`, `event_chairs`, `event_credits` (an event with no `calendar_id` is on its main requirement's calendar), `roles`, `role_permissions`, `grants`, `credits`, `chapter_settings`.
- **Tables added:** none. The schema pull request adds `calendar_editors` and gives each calendar a row for every role holding Create events except the starter Chair role, so nobody loses access and chairs get none. Permission `edit-all-calendars` ("Edit all calendars", Events, default holder the executive board) in `server/permissions/list.ts`. Chapter setting keys `chairsCanEditEvents` (false) and `cancelAfterStart` (false).
- **Server functions:**
  - `calendars.set-editors({ calendarId, editors: ({ roleId } | { positionId } | { groupId } | { memberId })[] })` · in run `canEditCalendar` → replaces the rows; refused for a subscribed calendar. Every calendar starts with an editor, as in Google Calendar: `calendars.create` adds a member row for whoever makes it, and `requirements.create` does the same for the requirement's calendar (`saveRequirementCalendar`, when it first makes the row). Whoever has Edit all calendars can add more.
  - `events.create` · in run `canEditCalendar` on the calendar it goes on. `events.update`, `events.cancel` and `events.delete` · in run `canEditEvent`; moving an event to another calendar needs `canEditCalendar` on both.
  - `events.cancel` refuses once the event has started, unless `cancelAfterStart` is on; then it also deletes the event's credit (`credits` where `event_id` is the event: closing's, linked and chair credit). No new column: `credits.event_id` already links each row back.
  - `chapter-settings.change` accepts both keys · change-chapter-settings.
  - 'create-events' leaves `server/permissions/list.ts`. The ticket's small migration first runs the schema pull request's editors insert again, adding only rows that don't exist yet, so a role given Create events or a requirement's calendar made since then isn't left out; it skips the starter Chair role (`chairRoleId`, or the role named "Chair" while that's unset). The roles named "Event organiser" and "Executive board", while they still hold Create events, also get 'edit-all-calendars', their default. Then it deletes the 'create-events' `role_permissions` rows.
- **Queries:** `canEditCalendar(access, calendar)`: an editor row reaches the member through `server/audience.ts` (a role row reaches whoever holds the role this term, through any grant), or they have edit-all-calendars. `canEditEvent(access, event)`: `canEditCalendar` on the event's calendar, or, with `chairsCanEditEvents` on, its organiser or a chair. `calendarsToEdit(db, access)` in `server/calendars.ts` is what the event form's Calendar select offers: the calendars the member can edit, never a subscribed one. `listCalendarEditors` in `server/calendar-editors.ts` lists a calendar's editors for its page, with who each reaches this term and the "Made it" label for the member the audit log shows made the calendar or its requirement. The organiser and chairs always run their event (check-in, guests, files, closing) whatever the setting.
- **Routes:** an editors list on `/settings/chapter/calendars/[id]`, where a calendar's editors without manage-calendars also see `/settings/chapter/calendars` with only their calendars; the two settings on `/settings/chapter/events`. Closing queue and Free time show in the menu to anyone who can edit a calendar.

#### Extra credit for chairs (switch `events`)

With the chapter setting `chairCredit` on, the organiser gives chosen chairs extra credit on the event form, picking the requirement and amount for each (Kingsley, 2026-12-17). It's never automatic, and it replaces the "running it" credit in `event_credits`.

- **Tables read:** `events`, `event_chairs`, `event_chair_credits`, `requirements`, `requirement_terms`, `chapter_settings`.
- **Tables added:** none. The schema pull request adds `event_chair_credits`. Chapter setting key `chairCredit` (false).
- **Server functions:** `events.create` and `events.update` accept `chairCredits: { memberId, requirementId, amount }[]` with `chairCredit` on → replace the event's rows; refused for a member who isn't a chair, a percentage requirement, or a requirement not set for the event's term. `chapter-settings.change` accepts `chairCredit` · change-chapter-settings. The form's "For running it" list goes; once that has deployed, a small migration deletes `event_credits` rows of kind 'running' and narrows `event_credits_kind` to ('attending', 'driving').
- **Closing (#97):** with `chairCredit` on, `events.close` writes one `credits` row per `event_chair_credits` row, `source = 'event'`, at the close itself, even when the close waits for approval.
- **Queries:** the event form and `getClosingList`'s "Chair · +1h" extras read the rows.
- **Routes:** `/events/new`, `/events/[id]/edit`; the setting on `/settings/chapter/events`.

#### Subscribed calendars (switch `subscribed-calendars`)

- **Tables read:** `calendars`, `calendar_audiences`.
- **Tables added:**
  - `calendars` gains `subscribed_google_id` text, unique (the Google calendar HQ reads; null for HQ's own), `google_name` text, `subscribed_public` boolean not null default false (whether Google's public iCal address answers; checked on add and on each read, kept when the check fails), `sync_token` text, `read_at` and `read_failed_at` timestamptz; check that `subscribed_google_id` and `requirement_id` are never both set.
  - `subscribed_calendar_events`: `id`; `calendar_id` → calendars cascade; `google_event_id` text; unique (`calendar_id`, `google_event_id`); `title`, `starts_at`, `ends_at`, `all_day`, `location`, `description` (sanitised HTML), `html_link`. Index on (`calendar_id`, `starts_at`). It holds 30 days back to 6 months ahead.
- **Server functions** (`calendars.ts`, permission manage-calendars): `calendars.find-subscribed({ idOrLink })` (a read: takes the calendar id from an id, public link, embed code or iCal address, and asks Google with a timeout), `calendars.subscribe({ id?, googleId, name, color, audience })` → inserts and queues the first full read, `calendars.update` (name, color, audience), `calendars.read-now({ calendarId })` → queues a read, `calendars.unsubscribe({ calendarId })` → deletes the row and its events.
- **Jobs:** an outbox `subscribed-calendar-read` per calendar, using the sync token after the first read: queued when Events is opened and the copy is over 15 minutes old, and by the daily sweep, which reads the whole window again (a sync token never reports events that only now fall inside it). A failed read sets `read_failed_at` and tells the people with manage-calendars once (a new kind).
- **Queries:** the calendar views' read (from #119) adds `subscribed_calendar_events` for the calendars the member can see, marked read-only. Search, the weekly email, Your sign-ups, Fits your free time, the heat map and clashes leave them out.
- **Routes:** `/settings/chapter/calendars/subscribe`, `/settings/chapter/calendars/subscribed/[id]`.

#### Folders in shared files (switch `shared-files`)

- **Tables read:** `shared_files`.
- **Tables added:**
  - `shared_file_folders`: `id`; `parent_id` → shared_file_folders cascade, null at the top level; `name` text not null; `slug` text unique (`/files/rush-week`); `created_by_member_id` → members set null; `created_at`. A unique index on (`coalesce(parent_id, '00000000-0000-0000-0000-000000000000')`, `lower(name)`), so no two folders in one place share a name.
  - `shared_files.folder_id` → shared_file_folders cascade, null (removing a folder takes its files and folders out of Shared files; Drive is untouched); `shared_files.slug` text unique (`/files?file=rush-week-schedule`).
- **Server functions** (`shared-files.ts`, permission manage-shared-files): `shared-files.create-folder({ id?, parentId?, name })`, `shared-files.rename-folder({ folderId, name })`, `shared-files.move({ fileId? | folderId?, toFolderId? })` (refuses moving a folder into itself or below it), `shared-files.remove-folder({ folderId })`; `shared-files.add` and #190's uploads take `folderId`.
- **Queries:** `listSharedFiles` (#139) gains `folderId`: left out, every file wherever it is (the home page reads it this way); null, the top level; an id, that folder. With a search or filter it covers every folder under that place and lists files flat with their folder's name. `listSharedFolders(db, { folderId, sort, dir })` gives the folders directly in one place, with each one's counts and newest change; `folderBySlug(db, slug)` gives a folder with its path. All of a chapter's folders are read at once (`loadFolderTree`, `server/shared-files/folders.ts`), so nesting needs no recursive query.
- **Routes:** `/files/[folder]`, `/files/manage/[folder]`.

#### Stars in shared files (switch `shared-files`)

- **Tables read:** `shared_files`, `shared_file_folders`.
- **Tables added:**
  - `shared_file_stars`: `id`; `member_id` → members cascade; `file_id` → shared_files cascade, `folder_id` → shared_file_folders cascade, check `num_nonnulls(file_id, folder_id) = 1`; partial unique indexes on (`member_id`, `file_id`) and (`member_id`, `folder_id`).
  - `shared_files` and `shared_file_folders` each gain `starred_for_everyone_by_member_id` → members set null and `starred_for_everyone_at` timestamptz.
- **Server functions** (`shared-files.ts`): `shared-files.star({ fileId? | folderId?, on })` · any-member (their own star); `shared-files.star-for-everyone({ fileId? | folderId?, on })` · manage-shared-files. Neither notifies anyone.
- **Queries:** `listSharedFiles` marks the member's own and everyone's stars; `starredBox(db, access)`: starred for everyone first, then the member's own, each with its folder's name.
- **Routes:** the Starred box on `/files`.

#### Dues amounts inherit through "Builds on" (switch `dues`)

"Builds on" is standard inheritance and overriding, which Kingsley confirmed on 2026-12-17: a type that builds on another inherits everything from it and can override any value, 0 included, but never drops what it inherits. Required amounts already work this way; dues amounts don't (an empty amount means no dues today), and the table refuses 0.

- **Tables read:** `dues_amounts`, `account_types` (`builds_on_id`), `member_account_types`.
- **Tables added:** none. The schema pull request relaxes `dues_amounts.cents` to >= 0.
- **Server functions:** `dues.set` keeps its input. An empty amount deletes the row, so the type takes the amount of the type it builds on; "0.00" saves a row of 0 (`readMoney` with zero allowed), so the type still has dues, at $0. A type with no row anywhere up its chain has no dues, as today.
- **Queries:** `loadAccounts` (`server/dues.ts`) resolves each member's usual dues through the "builds on" chain with `resolveTargets` (`lib/targets.ts`), which required amounts already use, instead of joining their own type's row. The dues task (#126) reaches every type with a resolved amount; a member at $0 is paid in full, so `syncDuesTask` ticks theirs off at once. The dues form shows each empty field's inherited amount as its placeholder.
- **Routes:** `/settings/chapter/money`. No new routes.

### Design work for the Designer Agent

`DESIGN.md` changes before the tickets that show them are built:

- **Account type form, "Builds on":** its hint says the type gets roles only ("Members of this type also get every role given to the type it builds on."). It now inherits everything: roles, required amounts, dues amounts and every "Who it's for" or "Who can see it" that picks its parent. Roles can't be taken away from a child. Needed by the dues inheritance ticket above.
- **Dues amounts:** a hint like the required amounts' ("Leave one empty to use the account type it builds on"), the inherited amount as each empty field's placeholder, and how "0.00" reads (dues of $0). Needed by the dues inheritance ticket.
- **A requirement inherited at 0:** how a member whose type is set to 0 sees it on their progress and on the requirement ("0 required", Met), and how the required-amount form reads a 0 that overrides the parent. Needed by #98 (which opens percentages to 0) and already true for hours and counts.
- **Record payment:** a "For" choice listing the member's charges with what's left on each (dues per term, each fee, each late fee), and each payment's charge in the member's history (#438). Needed by #439.
- **Event reminders:** the event form's reminder choice (none; the evening before at 6 PM, or 2 hours before for an event made less than a day ahead; 24 hours before; 2 hours before), defaulting to the evening before (#436). Needed by #135.
- **Closing approval:** how a closed event waiting for approval reads on the event, the closing page and the Closing queue; the Approve button; the two chapter settings (who gets "Close this event", and whether closing needs a second approval) (#437). Needed by #97, #101 and #102.
- **Audience pickers:** picking an account type shows that the types that build on it are included (the counts beside each type include them). Needed by the audience resolver enabler's first users: #98, the Calendars settings ticket, #142 and #136's announcements.

### Questions for the client: tickets too vague to design

Product choices the brief, `DESIGN.md` and the Decisions needed issue (#4) leave open, checked against all three on 2026-12-17. None is open now, and the Data and API sections below follow the answers.

Answered on 2026-12-17 (Kingsley): edit access is per calendar ([Edit access per calendar](#edit-access-per-calendar-switch-events)); chairs' extra credit is chosen per event when the chapter turns it on ([Extra credit for chairs](#extra-credit-for-chairs-switch-events)); each event chooses whether to offer the typed check-in code (#107); the waiting list moves the next person in at once and runs until sign-ups close, with "Ask me first" only when the chapter turns it on (#110); the "You're behind" email goes a chapter-set number of days before term ends, and falling behind is a weekly summary (#135); the store gets its own permission, "Manage the store", which the setup checklist gives the Treasurer (Decisions needed, question 39; see #131); who gets "Close this event" and whether closing needs a second approval are chapter settings (`closeTaskTo`, starting at the event's organiser and chairs, and `closeNeedsApproval`, starting off; see #97 and #102); an event's reminder is set on each event, starting at the evening before (#135); each payment is for one charge ("One transaction per due"; see [#439](data-and-api/milestone-3/439-record-a-payment-against-one-charge.md#439-record-a-payment-against-one-charge-switch-dues)); whoever saves a report chooses whether it's private or shared with everyone who can view reports (#154); a linked set needs every part that still exists, with an excused part counting as attended (#111); anyone with "Approve form answers" can approve a form, while only the named approver is told (#147); the attendance report leaves a member blank for an event they never signed up for, absent meaning signed up and didn't come (#152); and a member without an email can't sign in until an admin or exec member adds one.

Answered already, so not asked: whether choosing an account type includes the types that build on it (yes: standard inheritance and overriding, which Kingsley confirmed on 2026-12-17, with roles staying additive and no leaving a type out); who a group budget's "committee's chair" is (the brief, section 5: chair positions are the ones an admin grants the starter Chair role, since HQ never decides from a position's name); who creates the dues task (the brief's "ticks off the dues task" makes it HQ's own); "behind" on a percentage target (the brief: needing more than half of the meetings left).

### Tickets that need no Data and API section

- **Milestone 1:** #59 PostHog check, #60 Google accounts and real email, #61 Google sign-in on the live site, #62 Google's branding check, #64 R2 in production, #115 Google's calendar-reading review: checks and submissions on the live services, no tables or actions. #409 (how migrations are named and applied) is tooling: migrations from parallel pull requests land together ([decision record](../adr/0020-migrations-from-parallel-pull-requests.md)). #380, #401, #408 are bugs. #415 (landing a ready pull request within 30 minutes) is CI.
- **Milestone 2:** #165 (Google's second review) and #383 (tests only).
- **Milestone 3:** #143 (a script that records what Drive answers).
- **Milestone 4:** #65 Launch check (gains the squash step in the build plan), #82 Full test import (uses `invitations.import`).
- **#55 Help page:** a static page at `/help` that reads no database (no switch, per the ticket), plus tooltips. No schema, no functions.
