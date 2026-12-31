# HQ's data model: Shared pieces: build each once

Part of [HQ's data model](../data-model.md).

## Shared pieces: build each once

These are the parts more than one ticket needs. Each has one home. A ticket that needs one uses it, or extends it in place; it never writes a second copy.

### A. Audiences: who something is for

Grants, feature switches, tasks, events, profile fields and announcements all say "these account types, groups, positions or members". It's stored three ways and, apart from permissions and feature switches, worked out in one place, `server/audience.ts`:

| Stored as | Tables | Worked out by |
|---|---|---|
| One row per target, `num_nonnulls(account_type_id, group_id, position_id, member_id) = 1` | `grants`, `feature_switch_audience`, `task_audiences` | Tasks: `server/audience.ts` (`reachedMembers`, `rowsReaching`). Grants: `server/permissions/check.ts` and `server/roles.ts` `audiences`. Switches: `server/features/store.ts` `loadAudience` |
| jsonb `{ accountTypeIds, groupIds, positionIds }`, null for everyone | `events.who_can_see`, `events.who_can_sign_up`, `profile_fields.audience` | Events and free time: `server/audience.ts` (`reachesMember`, `reachedMembers`, `loadReach`) with `lib/audience.ts` for the event form. Profile fields: `canSee` in `server/profile-fields.ts` decides "some people" with `reachesMember` |
| jsonb tagged union with `kind` (everyone, executive board, account types, custom with members) | `announcements.audience` | `server/audience.ts` (`reachesMember`, `reachedMembers`) |

The plan from here:

- **Storing.** A new audience is a child table `<thing>_audiences` with one row per target, the same `num_nonnulls` check as `task_audiences`. No rows means "everyone" only where the thing says so; otherwise at least one row is required. Rows can be joined, indexed and checked by foreign keys, and "which tasks reach this member" is one query. Existing jsonb columns stay as they are until a ticket has another reason to touch them; there's no migration for its own sake before launch.
- **Working out.** One module, `server/audience.ts`, answers both questions every feature asks: *who does this audience reach in term T* (a set of member ids) and *does it reach this member* (from their `Access`). Everything above moves onto it as it's next touched, and every new ticket uses it from the start. `lib/audience.ts` stays the browser-safe half (reach keys, the event form's checks).
- **What a target means.** A group reaches the holders of its live positions that term and of the position that leads it (`server/group-members.ts`); a position reaches its holders that term; a member reaches themself; the executive board is the group with `is_executive_board`. An account type reaches its own members and the members of every type that builds on it, however far down (standard inheritance and overriding, which Kingsley confirmed on 2026-12-17: a type gets everything the type it builds on gets, can override any value, 0 included, and never drops anything). Picking a type always includes the types that build on it; an officer who wants only the parent type picks groups or members instead. Tasks, events, announcements, free time, profile fields and permissions follow the chain.
- **Removed members** (`members.removed_at`) are never reached.
- **Saved filters** (#141) aren't a kind of target. Choosing one in a picker adds the members it matches at that moment as member targets; a group email (#142) reads the filter when it sends.

### B. Feature gating

Only `server/features/`: `isOn` and `featureGate` (`check.ts`, `gate.ts`), `requireFeature` for pages (`page.ts`), `feature:` on `defineAction`, and `feature:` on a menu entry in `server/menu-entries/`. Home blocks (#137), notification kinds and menu entries all ask `isOn`. A new feature adds its own file to `server/features/entries/` (and `pnpm lists` rebuilds the list); nothing else decides whether a feature is on.

### C. Money: three books, one balance

| Book | What it answers | Tables | Read through |
|---|---|---|---|
| **Member balance** | What one member owes the chapter | `dues_terms`, `dues_amounts`, `member_dues`, `fees`, `member_fees`, `late_fees` (landing), less `dues_payments` | `loadAccounts` in `server/dues.ts` (each payment is for one charge) |
| **Ledger** | Cash the chapter took in or paid out | `ledger_entries` | `server/ledger.ts` |
| **Budgets** | What a group or position may spend in a term, and what's left | `budgets` (planned, #129), spending = its `ledger_entries` | planned `server/budgets.ts` |

- Every new kind of charge to a member joins `loadAccounts` and nothing else: reports (#153), home (#140), the dues task (#126), money notifications (#134) and late fees (#127) read balances only through it.
- Every change to a member's account type calls `followAccountTypes(tx, memberIds)` (`server/dues-tasks.ts`) in the same transaction, with the members' rows held by `lockMembers` from before the change; a change to what a type builds on runs inside `followBuildsOn(tx, change)`. They bring the dues tasks in step and tell money officers, once per member and term, who has paid more than they owe (`duesOverpaid`). The daily sweep's `catchUpDuesTasks` adds the dues task to a term that has dues but no task, and brings open ones in step.
- Budget spending is a ledger entry with a `budget_id` (#129), not a second spending table.
- Dues payments and store orders are not copied into the ledger by themselves; #128 decided this for dues, and the store follows it.
- HQ never records more paid than owed, so a balance is never a credit.
- **Each payment is for one charge**: a term's dues, one fee or one late fee, never several at once and never an amount spread over a balance (Kingsley, 2026-12-17: "One transaction per due… A member pays per due, not a grouping of dues or by amount"). Several payments on one charge, paying it in parts, are fine. Payments recorded before this have no charge: `loadAccounts` spreads them oldest-first over what's left, as today, until the contract migration in [#439](data-and-api/milestone-3/439-record-a-payment-against-one-charge.md#439-record-a-payment-against-one-charge-switch-dues) splits them.

### D. Credit from events

`credits` is the only place progress comes from; progress is added up when read, never stored. Closing (#97) and linked events (#111) write credit rows, so `credits` gains:

- `event_id` (uuid, references `events`, `on delete cascade`): the event the credit came from; null for credit added by hand.
- `source` (`'hand' | 'event' | 'linked'`, default `'hand'`): reopening an event deletes exactly `source = 'event' and event_id = <it>`; any change to a linked set deletes the set's `'linked'` rows and works them out again. Hand credit is never touched.

Who attended is decided in one table, `event_attendance_decisions` (#97), that reports (#152), percentage progress (#98), "Attended / Didn't attend" (#398) and HQ's own tasks (#102) all read.

### E. Is a task done

`task_completions` answers "is it done" for every task stored in `tasks`, however it's done: ticked by the member (now), approved form (#147, #149), covered dues (#126), a completed transition (#92). The action that makes it true writes the row in its own transaction, and the action that makes it false deletes it, while the task is still open. HQ's own to-dos (#102: submit attendance, close this event) aren't rows in `tasks`: they're worked out from the event's state when the task list is read, so they can't drift from it.

### F. Links to files elsewhere

`shared_files` (landing, #138) holds a link HQ checked anyone can open: a Drive file's id, resource key and dates, or another link's address, title, kind and site. `event_files` holds an event's links and uploads, and meeting minutes (#145) will hold a Doc link. All three are checked by **one** function, the link check in `server/links/` (#192's safe reader plus the Drive API-key read, #143), and the daily check (#144) runs over all three. Each keeps its own table because who can see it differs: every member sees shared files, only people who can see an event see its files and minutes.

### G. Member preferences

A member's own display choices are small and many: `officer_table_views`, `member_calendar_views` (landing), `hidden_calendars`, `not_busy_calendars`, `hidden_chapter_calendars` (landing), `member_calendar_adding`, `members.progress_sort`. New ones (home block order #137, shared-file view #139) go in **one** table instead of a table each:

`member_preferences` (`member_id` → members cascade, `name` text, `value` jsonb, primary key (`member_id`, `name`)), with each `name` and its zod schema listed in `server/preferences.ts`. Saving one is the action `preferences.save` in `server/actions/preferences.ts` (permission `any-member`), which validates the value against its name's schema and saves it for the signed-in member only. Reading one is `getPreference(db, actor, name)` in `server/preferences.ts`: the member's own value, or the entry's default when they have no row. Existing tables stay; the next ticket that touches one may move it.

`system_admin_preferences` (`system_admin_id` → system_admins cascade, `name` text, `value` jsonb, primary key (`system_admin_id`, `name`)) is the same for system admins, who aren't members, with each `name` and its schema in `server/system-admin-preferences.ts`. A table's rows per page and a log's View (`server/table-preferences.ts`) are kept in one of the two, so they follow the person to another computer.

### H. Chapter settings

`chapter_settings` is a key/value table: a key with no row has its default. Identity settings (`name`, `timeZone`, `color`, ...) are typed in `server/chapter-settings.ts`; other features keep their own keys (the menu, check-in settings, alert and upload settings, two-step settings). New chapter-wide settings are new keys here, not new single-row tables: the "so far" view (#98) and waiting-list hold hours (#110) are keys. (`late_fee_settings`, landing, is a single-row table; see conflict 9.)

### I. Side effects, jobs and notifications

- Emails, Google calls and pushes go through `outbox` in the same transaction as the change (`side-effects` skill). Work for later is a `scheduled_job` row in a 15-minute slot. A per-recipient send is recorded in `email_sends` so a retry skips who was reached.
- Notifications are made only by `sendNotification` (`server/notifications/send.ts`), with a `kind` from `server/notifications/kinds.ts`. Whether email or push goes out is the member's choice (`notification_choices`); senders never check it themselves.
- A job that loops over many members (cancelled event, group email, weekly email) is one outbox row whose handler records each recipient, never one row per member.

### J. CSV downloads

`toCsv` in `server/csv.ts` and `<DownloadCsvButton>`. A download is a `defineAction` named `<area>.download...` with permission `download-csvs`, checking the page's own permission inside `run`, writing one audit entry and returning `{ fileName, csv }` (`reports.download-member-details` is the pattern; `ledger.download` follows it).
