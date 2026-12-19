# HQ's data model

Every table HQ has, what each one is for, the server functions that change them, and the plan for building the rest: the schema pull request, the enabler tickets, and every remaining ticket's Data and API section (its tables, server functions, queries and routes). Written 2026-12-17 against `main` at `7405e07e` (78 tables in `server/db/schema.ts`), plus the tables in open pull requests, marked **landing**.

Words follow `GLOSSARY.md`. Decisions behind the model are in `docs/adr/`, mainly 0003 (one copy of HQ per chapter), 0004 (the database's free hours), 0005 (background jobs), 0010 (permissions), 0011 (actions), 0013 (feature switches), 0017 (requirements last across terms) and 0018 (how HQ is built from here).

## The rule

**A pull request that adds or changes a table, a column or a constraint follows this doc, or updates this doc in the same pull request.** That means: it uses the shared pieces below instead of building its own, puts its table in the area that owns it, and, if the ticket needs something this doc doesn't plan for, changes the plan here so the next ticket sees it. The reviewer checks the schema diff against this file. A change to an area's actions (a new action, a renamed one) updates that area's action list too.

## Contents

1. [Conventions every table follows](#conventions-every-table-follows)
2. [Shared pieces: build each once](#shared-pieces-build-each-once)
3. [Members and access](#1-members-and-access) (28 tables)
4. [Requirements, credit and tasks](#2-requirements-credit-and-tasks) (9)
5. [Events](#3-events) (8)
6. [Calendar](#4-calendar) (7)
7. [Money](#5-money) (7)
8. [Files](#6-files) (4)
9. [Notifications and email](#7-notifications-and-email) (6)
10. [System](#8-system) (9)
11. [Landing: tables in open pull requests](#landing-tables-in-open-pull-requests)
12. [Conflicts and engineering calls](#conflicts-and-engineering-calls)
13. [Build plan](#build-plan): the schema pull request, enabler tickets, slices, the squash, questions for the client, and every remaining ticket's Data and API section

## Conventions every table follows

- **Ids.** `uuid` with `defaultRandom()`. A table whose rows a form creates takes the form's idempotency key as its id instead (`fees`, `dues_payments`, `member_notes`), so a double submit makes one row. Better Auth's tables keep Better Auth's text ids.
- **Column names.** snake_case in the database, camelCase in Drizzle. Table names are plural nouns (`events`, `task_completions`); Better Auth's four (`user`, `session`, `account`, `verification`) keep its names, and the code calls them `accounts`, `sessions`, `signInMethods` and `verifications`.
- **Times.** `timestamp with time zone`, stored in UTC, written with `now()` from `server/clock.ts` through `$defaultFn(now)` so tests that pin the clock see them. A day with no time (a due date, a term's dates) is a `date` in `mode: "string"`, read in the chapter's time zone (`chapter_settings.timeZone`).
- **Money.** US dollars in whole cents, `integer`, with a `check` that it's positive (or zero where zero means something, as in `member_dues`). Direction lives in the table or a `direction` column, never in a negative amount.
- **Credit amounts.** `integer` in the requirement's unit: minutes for hours, a number for count and counter, events for percentage.
- **Enumerations.** `text` with a `check (... in (...))` constraint, and the list in TypeScript next to its use. Never a Postgres enum: adding a value to a check is one migration that old code survives.
- **Per term.** Anything that changes from term to term (account types, position holders, grants, targets, dues, tasks) has a `term_id` and is read for a term. "Today" means the term whose dates include today (`terms` never overlap), not `terms.is_current`, which is only the term screens open on.
- **Who did it.** A column `<verb>ed_by_member_id` pointing at `members` with `on delete set null`, and a time `<verb>ed_at`. The audit log is the history; these columns are only what screens show.
- **Deleting.** Three patterns, chosen per table and written in its comment:
  - *Soft delete* (`deleted_at`) for things past terms' records point at: account types, groups, positions, stored files. A soft-deleted row leaves every list, and its name can be reused (a partial unique index `where deleted_at is null`).
  - *Marked, never removed* for a member's own history: `members.removed_at` and `deleted_at`, `event_sign_ups.cancelled_at`, `events.cancelled_at` (landing).
  - *Hard delete* for everything else, cascading to its children. The audit log keeps the record's name, so nothing is lost from history.
- **Audit.** Every action writes exactly one `audit_log` row in its own transaction (`defineAction` does it). Tables don't keep their own change history; a table that needs "who changed it last" keeps only that pair of columns.
- **Constraints over code.** Uniqueness, foreign keys, one-of checks (`num_nonnulls(...) = 1`) and amount checks live in the database. The action's check is for a friendly message.
- **Indexes.** Every foreign key a screen filters by gets an index; lists a sweep reads get a partial index on what's waiting (`outbox_pending_idx`, `scheduled_job_waiting_idx`, `stored_files_unconfirmed_idx`).
- **Migrations.** `pnpm db:generate` after editing `schema.ts`; expand, then contract, because the deployed code must keep working against the new schema. Hand-written SQL (the terms exclusion constraint) goes at the end of the generated file. Migration numbers are given in merge order.
- **Stored per member, not per device.** A member's choices (views, sort orders, hidden calendars) are rows keyed by `member_id`, so they follow them to every device. See [Member preferences](#g-member-preferences).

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
- **What a target means.** A group reaches the holders of its live positions that term; a position reaches its holders that term; a member reaches themself; the executive board is the group with `is_executive_board`. An account type reaches its own members and the members of every type that builds on it, however far down (standard inheritance and overriding, which Kingsley confirmed on 2026-12-17: a type gets everything the type it builds on gets, can override any value, 0 included, and never drops anything). Picking a type always includes the types that build on it; an officer who wants only the parent type picks groups or members instead. Tasks, events, announcements, free time, profile fields and permissions follow the chain.
- **Removed members** (`members.removed_at`) are never reached.
- **Saved filters** (#141) aren't a kind of target. Choosing one in a picker adds the members it matches at that moment as member targets; a group email (#142) reads the filter when it sends.

### B. Feature gating

Only `server/features/`: `isOn` and `featureGate` (`check.ts`, `gate.ts`), `requireFeature` for pages (`page.ts`), `feature:` on `defineAction`, and `feature:` on a menu entry in `server/menu.ts`. Home blocks (#137), notification kinds and menu entries all ask `isOn`. A new feature adds its name to `server/features/list.ts`; nothing else decides whether a feature is on.

### C. Money: three books, one balance

| Book | What it answers | Tables | Read through |
|---|---|---|---|
| **Member balance** | What one member owes the chapter | `dues_terms`, `dues_amounts`, `member_dues`, `fees`, `member_fees`, `late_fees` (landing), less `dues_payments` | `loadAccounts` in `server/dues.ts` (each payment is for one charge) |
| **Ledger** | Cash the chapter took in or paid out | `ledger_entries` | `server/ledger.ts` |
| **Budgets** | What a group or position may spend in a term, and what's left | `budgets` (planned, #129), spending = its `ledger_entries` | planned `server/budgets.ts` |

- Every new kind of charge to a member joins `loadAccounts` and nothing else: reports (#153), home (#140), the dues task (#126), money notifications (#134) and late fees (#127) read balances only through it.
- Budget spending is a ledger entry with a `budget_id` (#129), not a second spending table.
- Dues payments and store orders are not copied into the ledger by themselves; #128 decided this for dues, and the store follows it.
- HQ never records more paid than owed, so a balance is never a credit.
- **Each payment is for one charge**: a term's dues, one fee or one late fee, never several at once and never an amount spread over a balance (Kingsley, 2026-12-17: "One transaction per due… A member pays per due, not a grouping of dues or by amount"). Several payments on one charge, paying it in parts, are fine. Payments recorded before this have no charge: `loadAccounts` spreads them oldest-first over what's left, as today, until the contract migration in [#439](#439-record-a-payment-against-one-charge-switch-dues) splits them.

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

A member's own display choices are small and many: `officer_table_views`, `member_calendar_views` (landing), `hidden_calendars`, `hidden_chapter_calendars` (landing), `member_calendar_adding`, `members.progress_sort`. New ones (home block order #137, shared-file view #139) go in **one** table instead of a table each:

`member_preferences` (`member_id` → members cascade, `name` text, `value` jsonb, primary key (`member_id`, `name`)), with each `name` and its zod schema listed in `server/preferences.ts`. Saving one is the action `preferences.save` in `server/actions/preferences.ts` (permission `any-member`), which validates the value against its name's schema and saves it for the signed-in member only. Reading one is `getPreference(db, actor, name)` in `server/preferences.ts`: the member's own value, or the entry's default when they have no row. Existing tables stay; the next ticket that touches one may move it.

### H. Chapter settings

`chapter_settings` is a key/value table: a key with no row has its default. Identity settings (`name`, `timeZone`, `color`, ...) are typed in `server/chapter-settings.ts`; other features keep their own keys (the menu, check-in settings, alert and upload settings, two-step settings). New chapter-wide settings are new keys here, not new single-row tables: the "so far" view (#98) and waiting-list hold hours (#110) are keys. (`late_fee_settings`, landing, is a single-row table; see conflict 9.)

### I. Side effects, jobs and notifications

- Emails, Google calls and pushes go through `outbox` in the same transaction as the change (`side-effects` skill). Work for later is a `scheduled_job` row in a 15-minute slot. A per-recipient send is recorded in `email_sends` so a retry skips who was reached.
- Notifications are made only by `sendNotification` (`server/notifications/send.ts`), with a `kind` from `server/notifications/kinds.ts`. Whether email or push goes out is the member's choice (`notification_choices`); senders never check it themselves.
- A job that loops over many members (cancelled event, group email, weekly email) is one outbox row whose handler records each recipient, never one row per member.

### J. CSV downloads

`toCsv` in `server/csv.ts` and `<DownloadCsvButton>`. A download is a `defineAction` named `<area>.download...` with permission `download-csvs`, checking the page's own permission inside `run`, writing one audit entry and returning `{ fileName, csv }` (`reports.download-member-details` is the pattern; `ledger.download` follows it).

## How actions are written

Every change goes through one action in `server/actions/<area>.ts` (`docs/adr/0011`, the `actions` skill): `defineAction({ name, input, permission, feature?, run, audit })` checks sign-in, the feature switch, the zod input and the permission, then runs `run` in one transaction with one audit entry. `defineRead` gives a read the same refusals with no transaction or audit. `defineSystemAction` is for the system admin login. Names are `"<area>.<verb>"` in kebab-case; four older names in `members` are camelCase (`members.updateProfile`, `members.saveProfileAnswers`, `members.setPhoto`, `members.removePhoto`) and stay, because the audit log stores them, but aren't a pattern to copy.

`orOwnRecord` lets a member make the change to their own record without the permission (profile, answers, photo). Each area below lists its actions as `name` (export) · permission. "In run" means the permission is `any-member` and `run` checks a role on the record (organiser, chair, the member themself).

## 1. Members and access

People, sign-in, terms, the chapter's structure and who may do what.

```mermaid
erDiagram
    members |o--o| user : "signs in as"
    user ||--o{ session : has
    user ||--o{ account : "signs in with"
    user ||--o| two_factor : has
    members ||--o{ member_account_types : "is, per term"
    account_types ||--o{ member_account_types : ""
    terms ||--o{ member_account_types : ""
    members ||--o{ member_account_type_changes : ""
    account_types |o--o{ account_types : "builds on"
    groups ||--o{ positions : holds
    positions ||--o{ position_holders : ""
    members ||--o{ position_holders : ""
    terms ||--o{ position_holders : ""
    roles ||--o{ role_permissions : ""
    roles ||--o{ grants : ""
    terms ||--o{ grants : ""
    grants }o--o| groups : "to"
    grants }o--o| positions : "to"
    grants }o--o| account_types : "to"
    grants }o--o| members : "to"
    positions ||--o{ position_overrides : ""
    members ||--o| admins : ""
    members ||--o{ system_grants : ""
    members ||--o| invitations : ""
    profile_fields ||--o{ profile_answers : ""
    members ||--o{ profile_answers : ""
    members ||--o{ member_notes : ""
    members ||--o| officer_table_views : ""
    members ||--o{ family_links : "big of"
    members ||--o{ family_links : "little of"
    families ||--o{ line_families : ""
    members ||--o| line_families : "starts line"
```

### Tables

**`members`**: a person on the chapter's records, signed in or not. Owner: `server/actions/members.ts`. Key columns: names (`first_name`, `last_name`, `middle_name`, `preferred_first_name`; read through `server/members/name.ts`), `pronouns`, `email` (unique, case-insensitive; null until an admin or exec member adds one, and a member with none can't sign in), `email_bounced_at`, `phone`, `birthday_month`/`birthday_day`, `apoonline_id` (unique, for the import), `imported_pnm_class`, `onboarding_step` (1 to 3, or null), `account_id` (unique), `progress_sort`. Relations: one optional account; nearly every other table points here. Delete: never deleted. `removed_at`/`removed_by_member_id` take them off the roster and out of sign-in (restorable); `deleted_at`/`deleted_by_member_id` erase their personal details, keep the name and also remove them. `audit_log.actor_member_id` is `on delete restrict`, so a member who made changes can't be hard-deleted.

**`user`** (code: `accounts`): Better Auth's sign-in. Key columns: `email` (unique, case-insensitive), `email_verified`, `two_factor_enabled`, `is_system_admin` (at most one), `record_visits`, `password_reset_forced_at`, `last_signed_in_at`. Relations: `members.account_id` → it; sessions, sign-in methods and two-step cascade from it. Delete: hard-deleted with the member's account (`members.delete-account`).

**`two_factor`** (code: `twoFactors`): Better Auth's two-step secret and backup codes, encrypted by Better Auth. Key: `user_id`, `set_up_at`, lockout counters. Delete: cascades with the account.

**`session`** (code: `sessions`): Better Auth's signed-in sessions. Key: `token` (unique), `expires_at`, `user_id`. Delete: signing out; a forced password reset deletes them all.

**`account`** (code: `signInMethods`): how an account signs in: `provider_id` "credential" holds the password hash; Google holds its tokens. Delete: disconnecting Google sign-in or Google Calendar deletes the Google row.

**`verification`** (code: `verifications`): Better Auth's one-time values (reset links, email change). Expires by `expires_at`.

**`rate_limit`** (code: `rateLimits`): sign-in attempt counts shared by every server. Better Auth owns it.

**`terms`**: a named period with start and end dates. Owner: `server/actions/terms.ts`. Key: `name` (unique), `starts_on`, `ends_on` (inclusive), `is_current` (at most one). Terms never overlap (exclusion constraint `terms_no_overlap`, hand-written in `drizzle/0002_permissions.sql`), so at most one includes any day. Delete: hard delete, refused while anything per-term uses it (foreign keys without cascade).

**`account_types`**: the chapter's account types (Potential New Member, Active, Associate, Alumni). Owner: `server/actions/account-types.ts`. Key: `name` (unique among live), `plural_name`, `sort_order`, `builds_on_id` (self), `graduation_place`, `graduates_to`. Delete: soft (`deleted_at`); deleting removes its grants and feature-switch audience rows.

**`member_account_types`**: a member's account type in a term. Primary key (`member_id`, `term_id`). This is the member's **Status** for that term. Delete: cascades with the member; replaced by `members.set-status` and graduation.

**`member_account_type_changes`**: the day a member's account type last changed part way through a term; no row means since the term's start. Primary key (`member_id`, `term_id`).

**`groups`**: a named part of the chapter holding positions. Owner: `server/actions/groups.ts`. Key: `name` (unique among live), `is_executive_board` (at most one), `is_testers` (at most one, made by migration with a fixed id `TESTERS_GROUP_ID`). Delete: soft, with its positions; deleting removes its grants, feature-switch audience rows and position overrides.

**`positions`**: a job inside a group. Key: `group_id`, `name` (unique in its group among live), `account_email` (its **Position account**). Delete: soft.

**`position_holders`**: who holds a position in a term. Primary key (`position_id`, `member_id`, `term_id`). Delete: hard (`groups.remove-holder`, `groups.assign-positions`).

**`roles`**: a named set of permissions. Key: `name` (unique). Delete: hard, cascading to its permissions and grants.

**`role_permissions`**: a role's permissions, each a name from `server/permissions/list.ts`. Primary key (`role_id`, `permission`).

**`grants`**: a role given to one group, position, account type or member for a term. Key: `role_id`, `term_id`, exactly one holder (`grants_one_holder`), unique per role, term and holder; `needs_approval`/`approver_member_id` stored for later proposals and ignored by the check. Delete: hard.

**`position_transitions`**: a position's hand-over from one term's holders to the next, done through its task (`tasks.how` 'transition'). Key: (`position_id`, `to_term_id`) unique, `from_term_id`, `task_id` (unique, cascade), `completed_at`, `completed_by_member_id`. Owner: `server/transitions.ts` and `server/actions/transitions.ts`. Delete: with its task, when an unfinished one loses either side's holders.

**`position_transition_steps`**: a step of a hand-over someone did. Primary key (`transition_id`, `step`), `step` one of the four position account steps ('backup-phone', 'backup-email', 'two-step', 'password') or a side's tick-off ('outgoing', 'incoming'), `done_by_member_id`, `done_at`. Delete: hard (unticking an account step), cascading with the hand-over.

**`position_overrides`**: one permission added to or taken away from a position's holders, with no term. Key: (`position_id`, `permission`) unique, `effect` 'add' | 'take-away', `set_by_member_id`, `set_at`. Delete: hard.

**`admins`**: the admin role, by name, no term. Primary key `member_id`; `added_by_member_id`, `added_at`. Delete: hard, refused if nobody could change permissions afterwards (`lastAdminCheck`).

**`system_grants`**: what the system admin gives an admin beyond the admin role (seeing System, changing feature switches). Primary key (`member_id`, `permission`). Not on the Permissions page.

**`invitations`**: one invitation per invited member, made with the member record. Key: `member_id` (unique), `token_hash` (SHA-256, never the token), `sent_at`, `expires_at`, `accepted_at`, `invited_by_member_id`. Sending again replaces the link. Owner: `server/actions/invitations.ts`.

**`profile_fields`**: the fields a profile shows, in order. Built-in fields have a `key` and can't be renamed, moved or deleted. Key: `name`, `kind` (short-text, paragraph, date, choice), `options`, `visibility` (everyone, some, officers, private), `audience` (jsonb, see [Audiences](#a-audiences-who-something-is-for)), `who_decides` (chapter, member), `who_edits` (member-and-officers, only-officers, nobody), `ask_during_onboarding`, `sort_order`. Delete: hard, cascading answers.

**`profile_answers`**: a member's answer and their own visibility choice. Primary key (`member_id`, `field_id`). Built-in name, pronouns, phone, email and birthday keep their values on `members`; their rows here hold only the choice.

**`member_notes`**: dated notes on a member's timeline for officers who manage the roster. Id is the form's key. Never edited: deleted and written again.

**`officer_table_views`**: each officer's columns and rows per page on the officer table. Primary key `member_id`. Their saved filters used to be a jsonb list here; #141 moved them to `saved_filters` and dropped the column.

**`families`**: a named group of lines. Key: `name` (unique, case-insensitive). Delete: hard, cascading `line_families`.

**`family_links`**: who is whose big. Primary key (`big_id`, `little_id`), `official`, `seq` (identity: the order links were made, so a member's line is their first official big's). A member can't be their own big.

**`line_families`**: which family a line is in, keyed by the member who starts the line. No row: no family.

### Actions

- **members** (`members.ts`, feature `roster` unless noted): `members.add` (addMember) · manage-the-roster; `members.updateProfile` (updateProfile) · manage-the-roster, or `orOwnRecord`; `members.saveProfileAnswers` (saveProfileAnswers) · manage-the-roster, or `orOwnRecord`; `members.setPhoto`, `members.removePhoto` · manage-the-roster, or `orOwnRecord`; `members.change-email` (changeMemberEmail) · in run; `members.force-password-reset` · force-a-password-reset (feature `force-password-reset`); `members.remove`, `members.restore` · remove-members (feature `remove-members`); `members.delete-account` · delete-an-account.
- **officer table** (`officer-table.ts`): `members.set-status` (setMemberStatus) · change-a-members-status; `members.set-positions` · manage-groups-and-positions; `members.save-officer-table-view` · any-member.
- **graduation** (`graduation.ts`, feature `graduation-order`): `graduation.set-order` · change-chapter-settings; `members.graduate` · change-a-members-status.
- **onboarding** (`onboarding.ts`): `members.accept-invitation`, `members.onboard-about`, `members.onboard-contact`, `members.onboard-details` · any-member (self).
- **invitations** (`invitations.ts`, `import-people.ts`, feature `invitations`): `invitations.invite`, `invitations.resend`, `invitations.change-email`, `invitations.import` · invite-and-import-members; read `previewPeopleImport`.
- **email change** (`email-change.ts`): `account.request-email-change` · any-member; `account.resend-email-change`, `account.cancel-email-change` · force-a-password-reset; `account.confirm-email-change` (from the emailed link).
- **profile fields** (`profile-fields.ts`, feature `roster`): `profile-fields.add`, `.edit`, `.move`, `.delete` · change-chapter-settings.
- **timeline** (`timeline.ts`, feature `member-timeline`): `members.add-note`, `members.delete-note` · manage-the-roster.
- **terms** (`terms.ts`, feature `chapter-setup`): `terms.create`, `terms.update`, `terms.delete` · change-chapter-settings; `terms.change-dates` · change-term-dates.
- **account types** (`account-types.ts`, feature `chapter-setup`): `account-types.create`, `.edit`, `.move`, `.delete` · change-chapter-settings.
- **groups and positions** (`groups.ts`, feature `groups-and-positions`): `groups.create`, `groups.update`, `groups.rename`, `groups.delete`, `groups.create-position`, `groups.rename-position`, `groups.set-position-account`, `groups.remove-position-account`, `groups.delete-position`, `groups.assign-positions`, `groups.add-holders`, `groups.remove-holder` · manage-groups-and-positions; `groups.add-override`, `groups.remove-override` · change-permissions (feature `roles-and-grants`).
- **roles and grants** (`roles.ts`, feature `roles-and-grants`): `roles.create`, `roles.update`, `roles.delete`, `grants.create`, `grants.remove` · change-permissions.
- **admins** (`admins.ts`): `admins.add`, `admins.remove` · change-permissions; the same names as system actions for the system admin.
- **setup** (`setup.ts`, feature `chapter-setup`): `setup.choose-leaders` (with an optional President), `setup.choose-positions` (the Treasurer and President group in Chapter settings), `setup.finish`, and the read `previewPositions` · change-permissions.
- **family tree** (`family-tree.ts`, feature `family-tree`): `family-tree.set-bigs`, `family-tree.set-littles` · edit-the-family-tree; `families.create`, `families.update`, `families.delete` · manage-families.
- **sign-in and privacy**: `google-sign-in.disconnect` · any-member (feature `google-sign-in`); `privacy.record-visits` · any-member; `accounts.two-step-settings` (system action).

## 2. Requirements, credit and tasks

What each member owes, their progress, and admin work they have to get done.

```mermaid
erDiagram
    requirements ||--o{ requirement_parts : has
    requirements ||--o{ requirement_terms : "set for"
    terms ||--o{ requirement_terms : ""
    requirement_terms ||--o{ requirement_targets : ""
    account_types ||--o{ requirement_targets : ""
    requirement_terms ||--o{ requirement_overrides : ""
    members ||--o{ requirement_overrides : ""
    requirement_terms ||--o{ credits : ""
    members ||--o{ credits : earns
    requirement_parts |o--o{ credits : "goes to"
    terms ||--o{ tasks : ""
    tasks ||--o{ task_audiences : "for"
    tasks ||--o{ task_completions : ""
    members ||--o{ task_completions : ""
```

### Tables

**`requirements`**: a rule members meet in each term it's set for, lasting across terms (`docs/adr/0017`). Owner: `server/actions/requirements.ts`. Key: `name`, `color` (one of eight), `kind` (hours, count, percentage, counter), `hand_credit_blocked`, `outside_cap` (null, or ≥ 0 and never for percentage). Delete: hard, cascading parts, terms, credit, targets, overrides and its calendar.

**`requirement_parts`**: named parts (Chapter, Campus, Community), in order. Delete: cascades; a credit's `part_id` becomes null.

**`requirement_terms`**: the terms a requirement is set for. Primary key (`requirement_id`, `term_id`). Credits, targets and overrides reference this pair, so none can exist for a term the requirement isn't set for.

**`credits`**: progress towards a requirement in a term, added up when read. Key: `requirement_id`/`term_id` (to `requirement_terms`, cascade), `member_id`, `part_id`, `amount` (≥ 0), `added_by_member_id`, `note`. Planned: `event_id` and `source` ([Credit from events](#d-credit-from-events)). Delete: hard (`credit.delete`).

**`requirement_targets`**: what members of an account type owe in a term ("required amount"). Primary key (`requirement_id`, `term_id`, `account_type_id`). A type with no row takes the type it builds on. A child overrides with a value, never by dropping the requirement (Kingsley, 2026-12-17): a row of 0 means the type still has it and owes 0, so its members show as Met. Hours and counts accept 0 today; a percentage accepts only 1 to 100, which #98 opens to 0.

**`requirement_overrides`**: one member's lowered amount for a requirement in a term, with the reason only officers see ("adjusted"). Primary key (`requirement_id`, `term_id`, `member_id`).

**`tasks`**: admin work members must get done by a date in a term. Owner: `server/actions/tasks.ts`. Key: `title`, `instructions`, `term_id`, `due_on`, `how` ('tick', 'dues', 'transition', 'form'), `created_by_member_id`. Closed is worked out when read: the later of `due_on` and the term's last day. Delete: hard, cascading.

**`task_audiences`**: who a task is for, one target per row, read as of the task's term (see [Audiences](#a-audiences-who-something-is-for)). An account type also reaches the types that build on it.

**`task_completions`**: a member's task is done. Primary key (`task_id`, `member_id`), `done_at`. Unticking deletes it. See [Is a task done](#e-is-a-task-done).

### Actions

- **requirements** (`requirements.ts`, feature `requirements`): `requirements.create`, `.update`, `.delete`, `.set-targets`, `.set-override`, `.remove-override` · set-requirements.
- **credit** (`credit.ts`, feature `requirements`): `credit.add`, `credit.delete` · add-credit-by-hand.
- **progress** (`progress.ts`, feature `requirements`): reads `viewMemberProgress`, `viewRequirementProgress` · any-member, checked in run.
- **tasks** (`tasks.ts`, feature `tasks`): `tasks.create`, `tasks.update`, `tasks.delete` · create-tasks; `tasks.mark-done`, `tasks.mark-not-done` · any-member (a task that's for them, not a hand-over's); reads `countAudience`, `viewManagedTasks`, `describeAudienceChange` · create-tasks, `viewOwnTasks` · any-member.

## 3. Events

Dated chapter activities, their sign-up list, check-in, attendance and closing.

```mermaid
erDiagram
    event_series |o--o{ events : "dates of"
    calendars |o--o{ events : "on"
    members |o--o{ events : organises
    events ||--o{ event_credits : gives
    requirements ||--o{ event_credits : ""
    events ||--o{ event_chairs : ""
    members ||--o{ event_chairs : ""
    events ||--o{ event_sign_ups : ""
    members ||--o{ event_sign_ups : ""
    events ||--o{ event_check_ins : ""
    members ||--o{ event_check_ins : ""
    events ||--o{ event_attendance : ""
    members ||--o{ event_attendance : ""
    events ||--o{ event_files : ""
    stored_files |o--o{ event_files : ""
```

### Tables

**`event_series`**: how a repeating event repeats (`repeat` jsonb, `lib/repeat.ts`). Every date is its own `events` row, made with the series, because every series ends.

**`events`**: a chapter event. Owner: `server/actions/events.ts`. Key: `title`, `starts_at`/`ends_at` (UTC; `all_day` runs midnight to midnight in the chapter's time zone), `locations` (jsonb list), `description` (sanitised HTML), `who_can_see`/`who_can_sign_up` (jsonb audiences, null for everyone), `organiser_member_id`, `volunteer_chairs`, `attendance_limit`, `sign_ups_open_at`/`sign_ups_lock_at`, `reminder` (when its reminder goes out, #135), `closed_at` and `closed_by_member_id`, `close_approved_at` and `close_approved_by_member_id` (the second approval, #97), check-in settings (`check_in_opens`, `check_in_closes`, secret `check_in_key` never sent to a browser, `check_in_latitude`/`longitude`), `calendar_id` (null: its main requirement's), `series_id`, `changed_alone`, `created_by_member_id`, `updated_at`. Landing: `cancelled_at`, `cancelled_by_member_id`, `cancel_message`. Delete: hard (#108, landing), cascading every `event_*` table; Google copies are removed through the outbox from `google_event_copies`, which outlives the row.

**`event_credits`**: what the event gives, per requirement: for attending (position 0 is the **Main requirement**), for running it (organiser and chairs) and for driving. Primary key (`event_id`, `kind`, `position`), `amount` ≥ 0. 'running' gives no credit any more: chairs' extra credit is chosen per chair in `event_chair_credits`, and [Extra credit for chairs](#extra-credit-for-chairs-switch-events) removes 'running'.

**`event_chair_credits`**: extra credit the organiser gives chosen chairs, when the chapter setting `chairCredit` is on. Primary key (`event_id`, `member_id`, `requirement_id`); (`event_id`, `member_id`) → `event_chairs` cascade, so removing a chair removes theirs; `requirement_id` → requirements cascade; `amount` > 0 in the requirement's unit. Written to `credits` when the event closes, never automatically.

**`event_chairs`**: the event's chairs, named or volunteered. Primary key (`event_id`, `member_id`), `volunteered`.

**`event_sign_ups`**: members on the **Sign-up list**. Primary key (`event_id`, `member_id`), `note`, `note_for_everyone`, `cancelled_at`. Nobody is taken off: cancelling marks the row, signing up again clears it. Guests aren't here (see #121).

**`event_check_ins`**: who checked in, once each. Primary key (`event_id`, `member_id`), `method` ('qr', 'hand'; #107 adds 'photo'), `at`, `by_member_id`. Checking in also puts the member on the sign-up list.

**`event_attendance`**: a member's **Attendance** report waiting for the closer: a `summary`, or `arrived`/`left_at` clock times, never both. One row per member, latest only. It never gives credit by itself.

**`event_files`**: flyers, documents and photos: an upload (`stored_file_id`) or a checked link (`url`, `name`, `site`), never both; `photo` for images added after the event started.

### Actions

- **events** (`events.ts`, feature `events`): `events.create` (createEvent) · in run (edit access to the calendar it goes on); `events.update` · in run (`canEditEvent`), with a scope for series dates; `events.sign-up`, `events.cancel-sign-up`, `events.save-sign-up-note`, `events.volunteer-to-chair`, `events.submit-attendance` · any-member, checked against `canSeeEvent`/`mayJoinEvent`. Landing (#108): `events.cancel`, `events.delete` · in run, with reads `describeEventCancel`, `describeEventDelete`. [Edit access per calendar](#edit-access-per-calendar-switch-events) has the rules for create, update, cancel and delete.
- **event files** (`event-files.ts`): `events.add-files`, `events.remove-file` · in run.
- **check-in** (`check-in.ts`, feature `check-in`): `check-in.open` · in run (organiser, chairs, close-events); `check-in.scan` · any-member; `check-in.by-hand` · in run; `check-in.settings` · change-chapter-settings; read `checkInScreen`.

## 4. Calendar

Chapter calendars in Google, members' own Google calendars, and free time.

```mermaid
erDiagram
    requirements |o--o| calendars : "has its own"
    calendars |o--o{ events : ""
    events ||--o| google_event_copies : "copy in Google"
    members ||--o{ hidden_calendars : ""
    members ||--o| member_calendar_adding : ""
    members ||--o{ member_event_copies : ""
    members ||--o| member_busy_sync : ""
    members ||--o{ member_busy_times : ""
```

### Tables

**`calendars`**: a chapter **Calendar**, published as a public Google calendar owned by HQ's calendar account. Owner: `server/actions/calendars.ts`. Key: `requirement_id` (unique, set for a requirement's calendar, cascade), `name`, `color` (HQ's own, never sent to Google), `google_calendar_id` (once the outbox made it). Delete: hard; its events move back to their main requirement's calendar.

**`calendar_editors`**: who can edit a calendar, like sharing a Google calendar: creating, changing, cancelling and deleting every event on it, and giving others edit access. Shaped as `calendar_audiences`: `calendar_id` → calendars cascade; one of `role_id` (→ roles cascade, since roles are deleted for good), `position_id`, `group_id` or `member_id` (cascade). Positions are the usual choice, so access follows an officer handover. "Edit all calendars" covers every calendar without rows.

**`google_event_copies`**: which Google calendar holds an event's copy. Primary key `event_id`, with no foreign key, so a copy can still be deleted after the event is gone.

**`hidden_calendars`** (code: `hiddenGoogleCalendars`): a member's own Google calendars they hid in HQ. Only Google's calendar id, never a name or event. Disconnecting deletes them.

**`member_calendar_adding`**: a member's choice to add the events they sign up for to their Google Calendar, and which calendar. No row: on, to their main one. `stopped_at` when their access ended.

**`member_event_copies`**: each copy HQ added to a member's own calendar. Primary key (`event_id`, `member_id`), no foreign key to events, for the same reason as `google_event_copies`.

**`member_busy_sync`**: when a connected member's calendars were last read for free time; read again only once an hour old.

**`member_busy_times`**: a member's busy start and end times for the next 8 weeks (never a title, place or guest), with the Google `calendar_id` they came from. Disconnecting deletes them.

### Actions

- **calendars** (`calendars.ts`, feature `google-calendars`): `calendars.create`, `calendars.delete` · manage-calendars.
- **members' Google calendars** (`google-calendar.ts`): `google-calendar.show`, `google-calendar.disconnect` · any-member (feature `calendar-reading`); `google-calendar.set-adding`, `google-calendar.add-signed-up`, `google-calendar.add-event` · any-member (feature `calendar-adding`).
- **HQ's Google accounts** (`google-connection.ts`): `google-connection.connect` · manage-hqs-google-connection.
- Landing (#119, `calendar-view.ts`, feature `month-calendar`): `calendar.save-view`, `calendar.set-hidden` · any-member; `calendar.set-color` · in run (set-requirements for a requirement's calendar, manage-calendars otherwise).

## 5. Money

What members owe and pay. Every amount is whole cents. See [three books, one balance](#c-money-three-books-one-balance).

```mermaid
erDiagram
    terms ||--o| dues_terms : ""
    dues_terms ||--o{ dues_amounts : ""
    account_types ||--o{ dues_amounts : ""
    members ||--o{ member_dues : ""
    terms ||--o{ member_dues : ""
    terms ||--o{ fees : "added in"
    fees ||--o{ member_fees : ""
    members ||--o{ member_fees : ""
    members ||--o{ dues_payments : ""
    members ||--o{ ledger_entries : "recorded"
```

### Tables

**`dues_terms`**: a term's dues: `due_on`, and `set_at` (the date a member's history shows the charge). Primary key `term_id`.

**`dues_amounts`**: what each member of an account type owes for a term's dues. Primary key (`term_id`, `account_type_id`), `cents` >= 0 (the schema pull request relaxes today's > 0). A type with no row takes the amount of the type it builds on, like required amounts; a row of 0 means it still has dues, at $0; a type with no row and nothing to build on has no dues.

**`member_dues`**: a **Dues change**: one member's own dues for a term, with a `note` only money officers see. Primary key (`member_id`, `term_id`), `cents` ≥ 0, `changed_by_member_id`, `changed_at`. Putting them back deletes it; the audit log keeps each change.

**`fees`**: a one-off fee. Id is the form's key; `term_id` (the term it was added in), `name`, `due_on` (null: due at once). Delete: hard, when its last member is removed.

**`member_fees`**: a member who owes a fee, and how much. Primary key (`fee_id`, `member_id`), `cents` > 0.

**`dues_payments`**: a payment the Treasurer recorded, made outside HQ. Id is the form's key; `member_id`, `cents` > 0, `paid_on`, `note` (the member sees it), `recorded_by_member_id`; the one charge it's for: `dues_term_id` (that term's dues, → `dues_terms`), `fee_id` (a fee the member owes, (`fee_id`, `member_id`) → `member_fees`) or `late_fee_term_id` (their late fee, (`member_id`, `late_fee_term_id`) → `late_fees`). At most one is set until the contract migration in [#439](#439-record-a-payment-against-one-charge-switch-dues) splits the older payments, then exactly one. The charge can't be removed while a payment is for it. Delete: hard (`dues.remove-payment`).

**`ledger_entries`**: the chapter's own money in and out, apart from what members owe. `direction` ('in' | 'out'), `cents` > 0, `entered_on`, `category` (free text; HQ starts with a list in `server/ledger.ts`), `note`, `recorded_by_member_id` (set null), `recorded_at`; index on `entered_on`. Delete: hard.

### Actions

- **dues** (`dues.ts`, feature `dues`, permission manage-dues-and-fees): `dues.set`, `dues.record-payment`, `dues.edit-payment`, `dues.remove-payment`, `dues.add-fee`, `dues.edit-fee`, `dues.remove-fee`, `dues.change`, `dues.put-back`. Landing: `dues.set-late-fees` (#127).
- **ledger** (`ledger.ts`, feature `ledger`, permission manage-the-ledger): `ledger.add-entry`, `ledger.edit-entry`, `ledger.delete-entry`, `ledger.download`.

## 6. Files

Objects HQ keeps in Cloudflare R2, and links it has read.

```mermaid
erDiagram
    members |o--o{ stored_files : uploads
    stored_files |o--o{ event_files : ""
    members ||--o{ link_reads : ""
```

### Tables

**`stored_files`**: one row per object in R2, written when its upload link is made and confirmed when the upload finishes. Key: `key` (unique), `bucket`, `kind` (from `STORED_FILE_KINDS`: profile-photo, announcement-image, description-image, event-file, check-in-photo, task-upload, store-photo, logo), `size`, `content_type`, `uploaded_by`, `confirmed_at`, `belongs_to_type`/`belongs_to_id` (what it's for, no foreign key), `deleted_at`/`deleted_by`/`delete_reason` (all or none). Delete: soft; the object is deleted from R2, the row stays. Owner: `server/actions/files.ts`.

**`unrecorded_files`**: keys the daily check found in R2 with no `stored_files` row, for the System page.

**`link_previews`**: what HQ read from a pasted link (title, image, site), so the same link isn't read again for a while; `opens_checked_at` when HQ last found it opens for anyone. Primary key `url`.

**`link_reads`**: each link read a member caused, for a per-member limit. Old rows are deleted as new ones are added.

### Actions

- **files** (`files.ts`): `files.request-upload`, `files.confirm-upload` · any-member (a later action attaches the file under its own permission); `files.delete` · in run; `getDownloadLink` for a time-limited link.
- **upload settings** (`upload-settings.ts`): `system.upload-settings` (system action).
- Landing (#138, `shared-files.ts`, feature `shared-files`, permission manage-shared-files): `shared-files.add`; reads `checkSharedLink`, `turnOnLinkSharing`. The Stored files page (#191) is over `stored_files` with no table of its own.

## 7. Notifications and email

```mermaid
erDiagram
    members ||--o{ notifications : receives
    members ||--o{ notification_choices : ""
    members ||--o| notification_seen : ""
    members ||--o{ announcements : "posted"
    stored_files ||--o| announcements : "image"
```

### Tables

**`notifications`**: one row per notification per member, made by `sendNotification`. Key: `key` (unique: sending twice makes one), `member_id`, `category` (events, attendance, tasks, money, announcements, blog, members, system), `kind`, `icon`, `parts` (the sentence), `href`, `actions` and `action_done` (must be one of `actions`), announcement styling (`priority`, `banner_tone`, `popup`, `exec_board`), `read_at`. Delete: the daily sweep deletes rows older than 12 months.

**`notification_choices`**: a member's push and email choices, only the ones they changed. Primary key (`member_id`, `kind`, `channel`), `channel` push or email.

**`notification_seen`**: when a member last looked at the notifications page; the bell counts what came after.

**`email_sends`**: one row per job and recipient, written before Gmail is called and marked `sent_at` after, so a retry sends only to who wasn't reached; `held_until` when Gmail's daily limit refused it. Unique (`job_key`, `address`); also counts today's emails.

**`mailbox_reads`**: where HQ last read a Google account's mailbox for bounces.

**`announcements`**: a post to members. `posted_by` (not null), `text`, `image_file_id` (stored file, kind announcement-image) and `image_description`, `audience` (jsonb tagged union, `lib/announcements.ts`), `priority` (standard, important), `card_links`, `post_at` (scheduled), `posted_at` (null while waiting; indexed), `edited_at`. Delete: hard.

### Actions

- **notifications** (`notifications.ts`, feature `notifications`): `notifications.read`, `notifications.act`, `notifications.open` · any-member (their own).
- **settings** (`notification-settings.ts`): `notification-settings.choose` · any-member.
- **bugs** (`bugs.ts`, feature `bug-reports`): `bugs.report` · any-member.
- **announcements** (`announcements.ts`, feature `announcements`, permission post-announcements): `announcements.post`, `announcements.update`, `announcements.post-now`, `announcements.delete`.

## 8. System

The audit log, feature switches, chapter settings, background jobs and HQ's own Google accounts.

```mermaid
erDiagram
    members |o--o{ audit_log : "made"
    feature_switch ||--o{ feature_switch_audience : "on for"
    feature_switch_audience }o--o| groups : ""
    feature_switch_audience }o--o| positions : ""
    feature_switch_audience }o--o| account_types : ""
    feature_switch_audience }o--o| members : ""
    members |o--o{ google_connections : connected
```

### Tables

**`audit_log`**: one entry per action, in the action's transaction. Key: `at`, `actor_kind` (member, system-admin, developer, hq; a member's entry names the member, any other names none), `actor_member_id` (`on delete restrict`), `action`, `summary` (words only, never input or personal details), `record_type`/`record_id`/`record_name`. Append only.

**`feature_switch`**: one row per feature still being built: `state` off, some or everyone, `changed_at`, `changed_by_member_id`. No row: off in production, on elsewhere.

**`feature_switch_audience`**: who a switch set to "some" is on for, one target per row.

**`chapter_settings`**: key/value chapter settings; no row means the default. See [Chapter settings](#h-chapter-settings).

**`outbox`**: work outside HQ, queued in the change's transaction and carried out with retries. Key: `key` (unique), `kind`, `payload`, `done_steps`, `attempts`, `last_error`, `claimed_until`, `done_at`.

**`scheduled_job`**: work for later, in a 15-minute slot; handed to QStash within 7 days (`handed_over_at`), moved to the outbox when due (`queued_at`).

**`job_calls`**: QStash calls per UTC day, for the System page.

**`google_connections`**: HQ's own Google accounts (`account` 'sending' or 'calendar'), with the encrypted refresh token, scopes, who connected it and `broken_at` when Google revoked it.

**`backups`**: each nightly backup that reached the bucket, inserted by the backup workflow.

### Actions

- **feature switches** (`feature-switches.ts`): `feature-switches.change` · in run (system grant "Change feature switches"); system actions `feature-switches.change`, `feature-switches.allow`, `feature-switches.disallow`.
- **chapter settings** (`chapter-settings.ts`): `chapter-settings.change` · change-chapter-settings; `chapter-settings.set-logo` · change-chapter-settings (feature `chapter-setup`).
- **menu** (`menu.ts`, feature `chapter-setup`, permission change-the-menu): `menu.show-page`, `menu.move-page`, `menu.add-link`, `menu.edit-link`, `menu.move-link`, `menu.remove-link`. The menu is one `chapter_settings` row.
- **reports** (`reports.ts`, feature `reports`): reads `viewMemberDetails`, `viewAttendance`, `viewProgressReport` · view-reports; `reports.download-member-details`, `reports.download-attendance`, `reports.download-progress` · download-csvs; read `copyMemberContacts` · view-reports (Who owes what's list: manage-dues-and-fees, feature `dues`).
- **system admin**: `system.alert-settings`, `system.advisor-email`.

## Landing: tables in open pull requests

Read from each pull request's diff on 2026-12-17. #400 (ledger), #396 (announcements), #391 (tasks) and #399 (stored files page) merged that day and are described in their areas above. #406, #410, #411 and #414 change no table.

| PR | Ticket | Adds | Area |
|---|---|---|---|
| #395 | #127 Late fees | `late_fee_settings` (one row: `enabled`, `cents`, `grace_days` 0 to 365, `first_due_on` so fees never apply back in time); `late_fees` (primary key `member_id`, `term_id`: at most one per member and term's dues; `cents`, `due_on`, `unpaid_by`, `added_at`). `loadAccounts` counts late fees as charges. | Money |
| #402 | #108 Cancel and delete | `events.cancelled_at`, `cancelled_by_member_id`, `cancel_message`. A cancelled event never counts toward progress. | Events |
| #404 | #119 Events page views | `member_calendar_views` (primary key `member_id`, `screen` phone \| large; `view` list, day, week, month); `hidden_chapter_calendars` (primary key `member_id`, `calendar_id`, cascade both). | Calendar |
| #407 | #138 Shared files | `shared_files`: `key` (unique: a Drive file's id, else the address without its fragment), `url`, `name` (HQ's), `title` (as read), `kind`, `site`, `drive_file_id`, `resource_key`, `file_created_at`, `file_modified_at`, `added_by_member_id` (not null, no `on delete`), `added_at`. | Files |

## Conflicts and engineering calls

Each is a place where two tickets, or a ticket and the code, imply different models. The Data and API sections take the proposed answer; each call is recorded on the tickets it affects. One turned out to be a product choice and moved to the [questions for the client](#questions-for-the-client-tickets-too-vague-to-design).

1. **Does an account type reach the types that build on it?** Permissions (`server/permissions/check.ts`) and tasks (`server/tasks.ts`) said yes; event audiences (`server/events.ts`, `lib/audience.ts`), free time (`server/free-time.ts`) and announcements (#136) said no. **Answered:** "builds on" is standard inheritance and overriding, which Kingsley confirmed on 2026-12-17. Every audience includes the types that build on the one picked; dues amounts inherit like required amounts; a type can override any inherited value, 0 included, but never drop what it inherits, so roles stay additive and a requirement set to 0 still applies, owing 0. The audience resolver enabler builds the chain once and moves events, announcements and free time onto it. Picking a type always includes the types that build on it, as a base type includes its subtypes; leaving one out for a single item isn't offered (an officer picks groups or members instead).
2. **Five audience resolvers, three storage shapes.** See [Audiences](#a-audiences-who-something-is-for). Announcements (#136) brought a third shape (a tagged union with members) while tasks (#91) used rows. Proposed: new audiences are row tables; one resolver; #129 and #142 are the first to use it. #136/#193 could keep their jsonb but resolve through it.
3. **Who drove (#97 vs #112).** #97, due in milestone 2, gives driving credit and shows "Drove · +1h", but carpools (#112) that would say who drove are in milestone 4. Proposed: #97 records `drove` on the closing decision, ticked by the closer; #112 only pre-fills it. Neither keeps a second "drove" record.
4. **Who can close an event.** #106 added `canRunCheckIn` (organiser, chairs, close-events); #97, #101, #102 and #133 each need "can close this event". Proposed: one `canCloseEvent` in `server/closing.ts`, which check-in uses too, with `canApproveClose` beside it.
5. **"The exec member responsible for a task" (#147, #149, glossary "Task") isn't modelled.** `DESIGN.md`'s task form answers it: "Who approves" picks one person among those with "Approve form answers", starting on the task's maker. Kingsley confirmed on 2026-12-17 that anyone with "Approve form answers" can approve, while only the named person is told of new answers. The Data and API sections add `tasks.approver_member_id`.
6. **Guests and the glossary.** The glossary said a guest is added "by email or through a shared link"; #121 drops sign-up by link ("a guest form or 'ask to join' dropped") and adds name-only guests. **Done:** the glossary now says so (#121).
7. **Calendars' "Who can see it", subscribed calendars, and shared-file folders and stars have no open ticket.** The roadmap puts them in launch, so they're [tickets to write](#tickets-to-write), designed in full.
8. **Saved filters (#141) vs announcements' picker (#136).** #136's audience picker offers saved filters, but they lived in one officer's `officer_table_views` jsonb. **Answered:** `saved_filters` rows (#141 moved them and dropped the column); pickers expand a filter to members with `filterMembers` when chosen; group email (#142) reads it at send time. Saved filters are rows, not `member_preferences`, because a group email points at one by id.
9. **`late_fee_settings` is a single-row table** (#395) where other chapter settings are `chapter_settings` keys. Not wrong (typed columns and checks), but the next settings ticket should pick one pattern; proposed: keys in `chapter_settings` for simple values, a table only when the setting has several related values that must change together.
10. **Minutes (#145) vs shared files (#138).** #145 says minutes are accepted "by the same rules as shared files" and #144's check covers them, but they must not appear in the shared file list. Proposed: their own `event_minutes` table, sharing the link check (shared piece F), so #144 checks both.
11. **Action area names drift.** `calendar.*` (#404) beside `calendars.*`; `account.*` beside `accounts.*`. Proposed: plural area names for new actions; existing ones stay, since the audit log stores them.
12. **Dues task (#126) needs a dues task to exist.** The brief treats the dues task as HQ's own ("lowering the dues to what's already paid ticks off the dues task"), so `dues.set` creates it.
13. **Per-member preference tables keep multiplying** (`officer_table_views`, `member_calendar_views`, `hidden_chapter_calendars`, `members.progress_sort`, and #137, #139 next). Proposed: `member_preferences` (shared piece G) from #137 on.
14. **A payment for one charge vs the payments already recorded.** The client's answer (each payment is for one charge) needs a charge on every payment, but `dues.record-payment` records none today and production already holds payments without one. Proposed: expand, migrate, contract. The schema pull request adds the charge columns with at most one set, [#439](#439-record-a-payment-against-one-charge-switch-dues) records new payments per charge, and its contract migration splits the older ones along today's oldest-first order and requires exactly one.
15. **Closing with approval off.** Credit counts from approval, so `events.close` with `closeNeedsApproval` off sets `close_approved_at` with the close and leaves `close_approved_by_member_id` empty. Every closed, unapproved event is then waiting for approval, whatever the setting is now, and turning the setting on or off never changes an event already closed.
16. **Filling `calendar_editors` without anyone losing access.** Create events is held through roles, and a role reaches people through grants to positions, groups, account types or members. One row per role holding it, on every calendar, reaches exactly the people who can create and edit events today; position rows alone would miss the other grants. Admins keep everything, since they hold every permission. The starter Chair role is left out: chairs edit only their own events, and only with `chairsCanEditEvents` on, so it gets no calendar access (#442) and Create events leaves it (#417). An earlier migration made it in every database under the name "Chair", and nothing else marks it until #417's `chairRoleId`, so the backfill leaves out the role with that name.
17. **Taking back a cancelled event's credit needs no new column.** Every credit an event gives (closing's, linked, chairs') has `credits.event_id`, so `events.cancel` deletes by it.
18. **The organiser and editing.** The answer names chairs only. Proposed: the organiser edits their event as a chair does, with `chairsCanEditEvents` on, and otherwise through calendar access like anyone else.
19. **Keeping linked credit right as a set changes.** A set needs every part that still exists, and parts can be added, taken out, cancelled, deleted, closed and reopened in any order. Proposed: one `recomputeLinkedCredit(tx, linkId)` that every one of those actions calls, which deletes the set's `'linked'` rows and writes them again from the parts as they are, instead of each action adjusting rows. An excused part keeps a member in the set but gives no credit of its own, as an excused member gets none from a single event.

## Build plan

How the rest of HQ is built. `docs/adr/0018-build-order-before-launch.md` records why. Milestone 1 holds the foundation (this doc, the schema pull request and the enabler tickets); every feature ticket after it is a vertical slice on that schema.

### Stage 1: the schema pull request

One pull request, in milestone 1 under the Foundation epic, builds every table, column, constraint and index the [Data and API sections](#data-and-api-milestone-1) add, in one migration. It holds a migration test (the migration applies to a database migrated from the previous `main`, and to an empty one) and integrity tests for every constraint it adds: each check refuses a bad row, each unique index refuses a duplicate, each foreign key's `on delete` does what the design says. It has no server functions, pages, menu entries or feature switches; tables nobody uses yet stay empty.

| Area | Adds |
|---|---|
| Events and calendars | `event_attendance_decisions`; `events.closed_by_member_id`, `events.guest_answers_read_at`, `events.link_id`, `events.reminder`, `events.close_approved_by_member_id`, `events.close_approved_at` and `events.offers_typed_code`; the waiting-to-close index; `event_chair_credits`; `calendar_editors`, filled so every calendar's editors are the roles holding Create events today, except the starter Chair role; `credits.event_id` and `credits.source`; `event_check_ins` photo and typed methods; `event_guests`, `event_waitlist`, `event_links`, `event_cars`, `event_car_riders`, `event_minutes`; `calendar_audiences`, `calendars` subscribed columns, `subscribed_calendar_events` |
| Tasks, members and reports | `tasks.how` values 'transition', 'dues' and 'form'; `tasks.dues_term_id`, `tasks.delete_uploads`, `tasks.approver_member_id`; `task_form_sections`, `task_questions`, `task_submissions`; `position_transitions`; `member_preferences`; `saved_filters`; `saved_reports` |
| Money and store | the `dues_amounts` check relaxed to `cents` >= 0; `dues_payments.dues_term_id`, `fee_id` and `late_fee_term_id` (the charge a payment is for, at most one); `budgets` (with its two visibility flags), `budget_audiences`, `ledger_entries.budget_id`; `store_items`, `store_item_sizes`, `store_orders` |
| Notifications and files | `announcements` banner and pop-up columns, `announcement_dismissals`; `group_emails`, `group_email_audiences`; `push_subscriptions`; `shared_files.thumbnail_file_id`, `unavailable_at`, `checked_at`, `uploaded`, `slug`, `folder_id` and the starred-for-everyone columns; `shared_file_folders`, `shared_file_stars`; `google_connections.account` 'files' |

- **Before it starts:** the open pull requests with tables (#395, #402, #404, #407) land first with their own migrations; the schema pull request treats their tables as existing.
- **Reviewed area by area:** its commits follow the areas above, one commit each, so a reviewer can read one area at a time. It splits into separate pull requests only if review truly can't cope, at the same lines, landed back to back.
- **The paused branches' tables** (`store_*` from `feat/131-chapter-store`, `event_cars` and `event_car_riders` from `feat/112-carpools`) are copied in as those branches built them. Those slices then drop their own migration and reuse the rest of their branch.
- **Chapter setting keys** (`progressSoFar`, `venmoAccount`, the waiting-list keys, `sharedFileUploadFolderId`, `closeTaskTo`, `closeNeedsApproval`) are code, not schema: each comes with its slice. The event rules (`chairsCanEditEvents`, `cancelAfterStart`, `chairCredit`, `waitlistAskFirst`, `closeTaskTo`, `closeNeedsApproval`) sit on Chapter settings › Events (`/settings/chapter/events`, change-chapter-settings), as `DESIGN.md` lays it out: the first of their tickets to be built adds that page, and each later one adds its own rows to it.
- **Client answers:** seven of the answers of 2026-12-17 change tables, and each is its own commit here: each payment is for one charge (`dues_payments`), each event sets its reminder (`events.reminder`), closing can need a second approval (`events.close_approved_*`), edit access is per calendar (`calendar_editors`), chairs' extra credit is chosen per event (`event_chair_credits`), each event chooses whether to offer the typed check-in code (`events.offers_typed_code`), and whoever saves a report chooses whether it's shared (`saved_reports.shared`).
- **Hand-written SQL at the end of the migration:** an event already closed is approved at its close time, and each calendar that isn't subscribed gets a `calendar_editors` row for every role whose `role_permissions` include 'create-events', except the role named "Chair" (conflict 16).

### Stage 2: enabler tickets

The [shared pieces](#shared-pieces-build-each-once) not built yet, each a small ticket in milestone 1 under the Foundation epic, landed before the first slice that uses it.

| Enabler | What it builds | First real use |
|---|---|---|
| One audience resolver | `server/audience.ts` (shared piece A), answering who an audience reaches in a term and whether it reaches a member. An account type reaches the types that build on it. Moves events, free time, tasks and announcements onto it: tasks behave as today, and events, announcements and free time start including the types that build on the one picked. Permissions keep their own chain for roles. | #98, counting the events a member could sign up for |
| Member preferences | `server/preferences.ts` (names and their schemas) and `preferences.save` (shared piece G) | #137, the home page's block order |
| One link check | The check in `server/links/` (shared piece F) taking a shared file, an event file or a minutes Doc, so the daily check (#144) runs over all three | #145, linking minutes |
| Closing rules (#423) | `canCloseEvent` in `server/closing.ts`, which check-in's `canRunCheckIn` then calls (conflict 4), and `canApproveClose` beside it | #97, closing an event |

The rest are built already: feature gating (B), the member balance (C), task completion (E), chapter settings (H), side effects (I) and CSV downloads (J).

### Stage 3: each ticket as one slice

Each remaining ticket is one pull request holding its server functions, queries, pages and tests, built to its Data and API section below and behind its feature switch. It adds no migration. A slice that finds a missing or wrong column updates this doc and adds a small migration in the same pull request, under [the rule](#the-rule). The planned exceptions are #141, which moves saved filters out of `officer_table_views.filters` and then drops that column, the Calendars settings ticket's unique calendar name index (see its section), the contract migration that gives every older payment one charge (see [#439](#439-record-a-payment-against-one-charge-switch-dues)), Edit access per calendar deleting the 'create-events' rows from `role_permissions`, Extra credit for chairs removing 'running' from `event_credits`, and #92 adding `position_transition_steps` (see their sections).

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

1. Delete `drizzle/` and generate one baseline migration from `server/db/schema.ts` against an empty database (drizzle-kit's `generate`, the equivalent of Prisma's `migrate diff --from-empty`).
2. Add back by hand the SQL drizzle-kit doesn't generate. Today that's the `keep_testers_group` function and `groups_keep_testers` trigger from `0004_feature_switches.sql`; search every migration for `CREATE FUNCTION`, `CREATE TRIGGER`, `CREATE VIEW` and `CREATE EXTENSION` first.
3. Prove it: a database built from the baseline and one migrated through every old migration give the same `pg_dump --schema-only`, in CI.
4. Mark the baseline applied on production and on the development database, in one transaction each: delete the old rows from `drizzle.__drizzle_migrations` and insert the baseline's hash and time, the same "resolve as applied" step Prisma documents. Nothing runs against the tables, and no data moves.

### After launch

Each new feature's data is designed in this doc before its tickets are written. Its migrations only add (a table, a nullable column, an index); removing or renaming is expand, migrate, contract over separate releases, so the code running in production always works with the schema in front of it. Migrations are never squashed again.

### Tickets to write

Features the brief, `GLOSSARY.md` and `DESIGN.md` put in launch that no open ticket builds. Each needs its issue written with the Data and API section below.

| Ticket | Milestone | Epic | Waits on |
|---|---|---|---|
| Calendars settings page and who can see each calendar | 2 | #17 Calendar | #404 (#119's views), the audience resolver enabler |
| Edit access per calendar | 2 | #17 Calendar | The Calendars settings ticket, whose calendar page holds the editors list |
| Extra credit for chairs | 2 | #16 Events and attendance | #97, whose closing writes the credit |
| Subscribed calendars | 2 | #17 Calendar | The Calendars settings ticket. The read-only Google permission was chosen on 2026-12-10 (Decisions needed, question 35); its switch goes on once an admin reconnects HQ's calendar account to grant it. |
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

- **Tables read:** `calendars`, `calendar_audiences`, `google_connections`.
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
- **Queries:** `listSharedFiles` (#139) gains `folderId`: folders first, then files, with each folder's counts and newest change; searching inside a folder covers the folders under it (a recursive query) and lists files flat with their folder's name; `folderBySlug` and the breadcrumb path.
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

Answered on 2026-12-17 (Kingsley): edit access is per calendar ([Edit access per calendar](#edit-access-per-calendar-switch-events)); chairs' extra credit is chosen per event when the chapter turns it on ([Extra credit for chairs](#extra-credit-for-chairs-switch-events)); each event chooses whether to offer the typed check-in code (#107); the waiting list moves the next person in at once and runs until sign-ups close, with "Ask me first" only when the chapter turns it on (#110); the "You're behind" email goes a chapter-set number of days before term ends, and falling behind is a weekly summary (#135); the store gets its own permission, "Manage the store", which the setup checklist gives the Treasurer (Decisions needed, question 39; see #131); who gets "Close this event" and whether closing needs a second approval are chapter settings (`closeTaskTo`, starting at the event's organiser and chairs, and `closeNeedsApproval`, starting off; see #97 and #102); an event's reminder is set on each event, starting at the evening before (#135); each payment is for one charge ("One transaction per due"; see [#439](#439-record-a-payment-against-one-charge-switch-dues)); whoever saves a report chooses whether it's private or shared with everyone who can view reports (#154); a linked set needs every part that still exists, with an excused part counting as attended (#111); anyone with "Approve form answers" can approve a form, while only the named approver is told (#147); the attendance report leaves a member blank for an event they never signed up for, absent meaning signed up and didn't come (#152); and a member without an email can't sign in until an admin or exec member adds one.

Answered already, so not asked: whether choosing an account type includes the types that build on it (yes: standard inheritance and overriding, which Kingsley confirmed on 2026-12-17, with roles staying additive and no leaving a type out); who a group budget's "committee's chair" is (the brief, section 5: chair positions are the ones an admin grants the starter Chair role, since HQ never decides from a position's name); who creates the dues task (the brief's "ticks off the dues task" makes it HQ's own); "behind" on a percentage target (the brief: needing more than half of the meetings left).

### Tickets that need no Data and API section

- **Milestone 1:** #59 PostHog check, #60 Google accounts and real email, #61 Google sign-in on the live site, #62 Google's branding check, #64 R2 in production, #115 Google's calendar-reading review: checks and submissions on the live services, no tables or actions. #409 (how migrations are numbered) is on hold until after launch: the schema pull request is one migration landed by one session, and slices add none, so nothing collides. #380, #401, #408 are bugs. #415 (landing a ready pull request within 30 minutes) is CI.
- **Milestone 2:** #165 (Google's second review) and #383 (tests only).
- **Milestone 3:** #143 (a script that records what Drive answers).
- **Milestone 4:** #65 Launch check (gains the squash step in the build plan), #82 Full test import (uses `invitations.import`).
- **#55 Help page:** a static page at `/help` that reads no database (no switch, per the ticket), plus tooltips. No schema, no functions.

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

### Data and API: milestone 2

#### #97 Closing and reopening an event (switch `events`)

- **Tables read:** `events`, `event_credits`, `event_chairs`, `event_sign_ups`, `event_check_ins`, `event_attendance`, `credits`.
- **Tables added:**
  - `event_attendance_decisions`: primary key (`event_id` → events cascade, `member_id` → members cascade); `decision` text check in ('approved', 'rejected', 'excused'); `amounts` jsonb null (null: the event's amounts; otherwise `{ "<kind>:<position>": amount }` per `event_credits` row); `drove` boolean not null default false; `decided_by_member_id` → members set null; `decided_at` timestamptz not null. Index on `member_id`.
  - `events.closed_by_member_id` → members set null.
  - `credits.event_id` → events cascade, null; `credits.source` text not null default 'hand', check in ('hand', 'event', 'linked'); check `(source = 'hand') = (event_id is null)`. Index on `event_id`.
  - `events.close_approved_at` timestamptz null and `events.close_approved_by_member_id` → members set null, for the second approval (Kingsley, 2026-12-17). Checks: approved only once closed (`close_approved_at is null or closed_at is not null`), an approver only with a time, and the approver is never the closer. The schema migration sets `close_approved_at = closed_at` on any event already closed, so none waits for approval.
  - Chapter setting key `closeNeedsApproval` (boolean, default false).
- **Server functions** (`server/actions/closing.ts`):
  - `events.save-decisions({ eventId, decisions: { memberId, decision, amounts?, drove }[] })` · in run `canCloseEvent` → upserts decisions (the closer's work saved as they go).
  - `events.close({ eventId })` · in run `canCloseEvent` → locks the event row `for update`, refuses if `closed_at` is set, writes one `credits` row per approved member per `event_credits` row (attending for everyone approved; driving where `drove`), `source = 'event'`, and, with `chairCredit` on, one per `event_chair_credits` row at the close itself, whatever the approval setting; sets `closed_at`, `closed_by_member_id`; deletes check-in photos (#107). With `closeNeedsApproval` off it also sets `close_approved_at` to the same time and queues credit and attendance notifications (#133). With it on, the credit waits: no `credits` rows yet, and HQ tells whoever can approve.
  - `events.approve-close({ eventId })` · in run `canApproveClose` → locks the event row `for update`, refuses unless it's closed and not approved, writes the credit rows `events.close` would have, sets `close_approved_at` and `close_approved_by_member_id`, and queues the credit and attendance notifications. Members' hours and credit count from here.
  - `chapter-settings.change` accepts `closeNeedsApproval` · change-chapter-settings. Turning it off approves nothing that's waiting; those events still need their approval.
  - `events.reopen({ eventId })` · in run `canCloseEvent` → deletes `credits` where `event_id` and `source = 'event'`, and linked credit (#111); clears `closed_at`, `closed_by_member_id` and both approval columns. Decisions stay, so closing again starts from them. Reopening is also how a close waiting for approval goes back, with no credit to take away; there's no separate decline.
- **Reads** (`server/closing.ts`): `canCloseEvent` and `canApproveClose` (#423); `getClosingList(db, access, eventId)`: everyone signed up (not cancelled) or checked in, with check-in method and time, submitted attendance, saved decision, the event's amounts and "Chair · +1h" (from `event_chair_credits`) / "Drove · +1h" extras. Guests (#121) show without decisions.
- **Routes:** `/events/[id]/close`, which shows a closed event waiting for approval and its Approve button to whoever `canApproveClose`; `closeNeedsApproval` on `/settings/chapter/events`.

#### #98 Percentage targets and the "so far" view (switch `requirements`)

- **Tables read:** `requirements`, `requirement_terms`, `requirement_targets`, `requirement_overrides`, `events`, `event_attendance_decisions`, `chapter_settings`.
- **Tables added:** chapter setting key `progressSoFar` (boolean, default false).
- **Server functions:** `chapter-settings.change` accepts `progressSoFar` · change-chapter-settings. `requirements.set-targets` accepts 0%: `readAmount` (`lib/targets.ts`) takes 0 to 100 for a percentage, so a type that builds on another can override its parent with 0 and still have the requirement, owing 0 (Kingsley, 2026-12-17: a type overrides values but never drops them).
- **Queries:** in `server/progress.ts`, `percentageProgress(db, memberId, requirementId, termId)`: counted events are this term's events whose main requirement is the requirement, not cancelled, that the member could sign up for (`server/audience.ts`), minus those where their decision is 'excused'; attended are approved decisions. An event is done once its close is approved (`close_approved_at` set, which the close itself does when the chapter needs no second approval), and only then do its approved and excused decisions count; every other counted event is left, including ended ones waiting to be closed or approved, and the "so far" total is the done events. Someone signed up or approved as attending counts as able to sign up. Returns attended, total, left, needed, `behind` (needs more than half of the events left, as the brief says) and `cantMeet`. `memberProgress` uses it for percentage requirements.
- **Routes:** existing `/requirements`, `/requirements/[id]`, home's My progress; `/settings/chapter/general` gets the setting.

#### #101 Events waiting to be closed (switch `events`)

- **Tables read:** `events`, `event_chairs`.
- **Tables added:** partial index `events_waiting_to_close_idx` on `events (ends_at) where closed_at is null and cancelled_at is null`.
- **Server functions:** none.
- **Queries:** `listEventsToClose(db, access)` in `server/closing.ts`: ended, not closed, not cancelled, where `canCloseEvent`, oldest first, with how long each has waited; then closed events waiting for approval (`closed_at` set, `close_approved_at` null) where `canApproveClose`, with who closed them.
- **Routes:** `/closing-queue` (already in the menu).

#### #107 Check-in by photo, and the code at online events (switch `check-in`)

- **Tables read:** `events`, `event_sign_ups`, `chapter_settings` (check-in settings), `stored_files`.
- **Tables added:** `event_check_ins.method` check adds 'photo' and 'typed'; `event_check_ins.photo_file_id` → stored_files, null; check `(method = 'photo') = (photo_file_id is not null)`; `events.offers_typed_code` boolean not null default false (Kingsley, 2026-12-17: the organiser chooses).
- **Server functions** (`check-in.ts`):
  - `check-in.photo({ eventId, fileId })` · any-member, in run: on the list or may join, check-in open, photo allowed in check-in settings, file confirmed with kind check-in-photo → inserts the check-in, puts them on the sign-up list.
  - `check-in.typed({ code })` · any-member, in run: finds the one event offering the typed code whose check-in is open and whose current code, or the one before it for 10 seconds, matches (no match is a wrong code); inserts the check-in, no location check. Codes are unique among events with check-in open. What a QR code holds never checks anyone in here.
  - `events.create` and `events.update` accept `offersTypedCode`. The form starts it on for an online-only event (every location is a call link, `lib/locations.ts`) and off otherwise, and a hybrid event can turn it on.
- **Queries:** `checkInScreen` (existing) shows the typed code when the event offers it.
- **Routes:** existing `/events/[id]/check-in` and `/check-in/[code]`, new `/check-in` (the code to type) and `/check-in/[eventId]/photo`; the photo is uploaded with `files.request-upload`/`files.confirm-upload` first. Closing (#97) deletes the event's check-in photos with reason "event closed".

#### #118 Find a time (switch `calendar-reading`)

Built on the paused branch `feat/118-find-a-time-heat-map`; the slice reuses it.

- **Tables read:** `events` (the form's who-can-sign-up audience), `member_busy_times`, `members`, `member_account_types`, `position_holders`.
- **Tables added:** none.
- **Server functions:** none.
- **Queries:** the heat map in `server/free-time.ts` for the form's audience and week, with `lib/find-a-time.ts` and `lib/heat.ts` working out the shading; a read Server Action in `app/(app)/(shell)/events/actions.ts` refreshes it when the audience changes.
- **Routes:** a "Find a time" tab on `/events/new` and `/events/[id]/edit`.

#### #120 Sharing calendars and events (switch `calendar-sharing`)

- **Tables read:** `calendars`, `google_event_copies`, `events`, `event_chairs`.
- **Tables added:** none: Google holds who a calendar is shared with.
- **Server functions:**
  - `calendars.share({ calendarId, email })` · share-calendars → outbox `calendar-share` (Google ACL insert, reader role). Refuses a calendar without a Google id yet.
  - `calendars.unshare({ calendarId, email })` · share-calendars → outbox `calendar-unshare`.
- **Queries:** `calendarSharing(db, calendarId)`: its public address and subscribe links, and the people it's shared with, read from Google's ACL with a timeout (last known on failure). `eventPublicLink(db, access, eventId)`: the event's Google link from `google_event_copies`, for the organiser and chairs.
- **Routes:** the share dialog on the calendar's settings page (`/settings/chapter/calendars/[id]`, from the Calendars settings ticket) and "Share" on `/events/[id]`.

#### #121 Guests added by organisers (switch `guests`)

- **Tables read:** `events`, `event_chairs`, `event_sign_ups`.
- **Tables added:** `event_guests`: `id` uuid; `event_id` → events cascade; `name` text not null; `email` text null; `answer` text not null default 'needs-action', check in ('needs-action', 'yes', 'no', 'maybe'); `answer_read_at` timestamptz; `added_by_member_id` → members set null; `added_at`. Unique index on (`event_id`, lower(`email`)) where `email` is not null. Index on `event_id`.
- **Server functions** (`server/actions/guests.ts`), each in run `canEditEvent`, and each queues nothing for a guest with no email:
  - `events.add-guest({ eventId, id?, name, email? })` → refuses a full event (spots taken counts guests whose answer isn't 'no', and spots held for the waiting list); inserts; with an email, outbox `google-event-attendees` (Google sends the invitation).
  - `events.remove-guest({ guestId })` → deletes; outbox the same; a guest who wasn't 'no' leaves a spot, which `fillSpot` gives to the next member waiting.
  - `events.set-guest-answer({ guestId, answer })` → updates; outbox the same, with `guestId` in its payload; a change to 'no' leaves a spot, which `fillSpot` gives to the next member waiting.
  - The `google-event-attendees` row writes the event to Google as any event write does. Every write of an event carries its guests with an email as attendees (Google's update replaces the whole event) and asks Google to email them (`sendUpdates=all`). Guests answer in Google, so a write first reads Google's copy and sends back each guest's answer there; HQ's answer goes out only for a guest new to the copy and for the guest in the row's `guestId`, whose answer someone just changed in HQ. Deleting an event asks it too, so guests get Google's cancellation.
- **Queries:** `getEvent` (`server/events.ts`) returns `guests` in the order they were added, and the list shows them first, marked as guests, as DESIGN.md says; `spotsTaken` adds guests not 'no'. Closing never gives guests credit.
- **Routes:** "Add guests" from More actions on `/events/[id]`.

#### #122 Guests' answers from Google (switch `guests`)

- **Tables read:** `events`, `event_guests`, `google_event_copies`.
- **Tables added:** `events.guest_answers_read_at` timestamptz.
- **Server functions:** `events.refresh-guest-answers({ eventId })` · in run `canSeeEvent` → reads the Google event's attendees with a timeout and updates `event_guests.answer` and `answer_read_at`; audit only when an answer changed (else returns `null`). The event page calls it after it renders when the last read is over 10 minutes old.
- **Jobs:** `scheduled_job` `guest-answers:<eventId>:lock` in the slot before `sign_ups_lock_at` (made or moved by `events.create`/`events.update`); the closing list read calls the refresh first; the daily sweep refreshes events in the next 14 days.
- **Queries:** the list shows the last answers and `answer_read_at` when Google is down.
- **Routes:** none new.

#### #123 Clash marks and event suggestions (switch `calendar-reading`)

- **Tables read:** `events`, `event_sign_ups`, `event_credits`, `credits`, `requirement_targets` (through `memberProgress`).
- **Tables added:** none.
- **Server functions:** none.
- **Queries:** in `server/calendar-view.ts`, `loadCalendarView` (from #119) marks each chapter event that overlaps a busy event in the member's shown Google calendars (read live, as the calendar views do; copies of chapter events don't count) and says which one (`clashWith`: the first by start). `lists.fits` (the Fits your free time box, its count and its Show) is every upcoming event from today on that the member may sign up for, that isn't full and doesn't clash, ordered by what the member is behind on: the rows of `memberProgress` for the current term with status behind, most behind first. Events giving credit for attending to the most behind requirement come first, then the next, then the rest, each group by start time, and `fitsFirst` names the requirement it leads with. `clashWith(db, memberId, event, deps?)` in `server/free-time.ts` is the same read for one event, for the event page's flash. Both are empty while `calendar-reading` is off or Google Calendar isn't connected. The ticket said the next 4 weeks; the design says from today on, which is what #119 built and what the counters use, so it stays.
- **Routes:** the marks in `/events` views; suggestions, with the line saying why they're in that order, in the "Fits your free time" box and in List with Show on Fits your free time; the flash on `/events/[id]`; not connected shows the connect invitation.

#### #398 Cancelled marks, and Attended or Didn't attend (switch `month-calendar`)

- **Tables read:** `events`, `event_sign_ups`, `event_attendance_decisions`.
- **Tables added:** none.
- **Server functions:** none.
- **Queries:** the calendar views' event read (from #119) adds `cancelledAt`, and for the member's past sign-ups `attendance`: 'attended' (decision approved), 'excused' (decision excused), 'didnt-attend' (closed without either) or null (not closed, a close still waiting for its second approval included).
- **Routes:** `/events` views.

### Data and API: milestone 3

#### #92 Transitions between terms (switch `transitions`)

- **Tables read:** `positions`, `position_holders`, `terms`, `grants`, `tasks`, `task_completions`.
- **Tables added:** `position_transitions`: `id`; `position_id` → positions; `from_term_id`, `to_term_id` → terms; `task_id` → tasks cascade, unique; `completed_at` timestamptz; `completed_by_member_id` → members set null; unique (`position_id`, `to_term_id`). `tasks.how` check adds 'transition'. Added by this slice: `position_transition_steps` (`transition_id` → position_transitions cascade, `step`, `done_by_member_id` → members set null, `done_at`; primary key (`transition_id`, `step`)), since the hand-over task shows who did each account step and each side's tick-off, and when.
- **Server functions:**
  - Inside `groups.add-holders`, `groups.assign-positions`, `groups.remove-holder`, `members.set-positions` and removing someone from the chapter: next term's holders who don't hold the position this term, on a position with this term's holders, create the transition task (title "Hand over {position}"; audience: both terms' holders as member targets; due this term's last day, as `DESIGN.md` shows it) and the `position_transitions` row, once; later changes keep the audience in step, undo steps and ticks by someone no longer on their side, and an unfinished one goes when either side is left empty. Shared files' position accounts follow the positions the permission check gives, so they move with a finished transition too.
  - `transitions.mark-step({ transitionId, step, done })` · in run: an incoming holder, only for a position with an account, until the incoming side has ticked off.
  - `transitions.tick-off({ transitionId })` · in run: an outgoing holder, or an incoming holder once the account steps are done; someone holding it in both terms ticks off neither side. When one outgoing and one incoming holder have both ticked (or the incoming one, when nobody leaves), sets `completed_at` and marks the task done for everyone in it, in the same transaction. Takes the place of `tasks.mark-done` for a transition task, which refuses it, since it moves permissions (`lastAdminCheck`) and is behind its own switch.
  - `transitions.complete({ transitionId })` · in run: admins and the executive board → sets `completed_at`, the same way.
- **Queries:** the permission check (`server/permissions/check.ts`) reads completed transitions: from `completed_at`, the outgoing holders' grants through that position stop and the incoming holders' start, even before their term; a member holding it in both terms keeps it. Admins are untouched. The task page shows the position account's steps first when `positions.account_email` is set.
- **Routes:** `/tasks/[id]` (transition steps); the position page `/groups/[id]/positions/[positionId]` shows the transition.

#### #100 Officers' task table (switch `tasks`)

- **Tables read:** `tasks`, `task_audiences`, `task_completions`, `task_submissions`, `members`.
- **Tables added:** none.
- **Server functions:** `tasks.download({ taskId, filter })` · download-csvs, and create-tasks in run → `{ fileName, csv }`.
- **Queries:** `whosDone(db, task)` (exists) gains each member's state: done, waiting for approval (a submitted form, #147), overdue or not yet due.
- **Routes:** `/tasks/[id]/members` (exists) with the Overdue filter and "Download CSV".

#### #102 Tasks HQ adds on its own (switch `tasks`)

- **Tables read:** `events` (`closed_at`, `closed_by_member_id`), `chapter_settings`, `event_check_ins`, `event_attendance` (`updated_at`), `event_attendance_decisions` (`decided_at`, `decided_by_member_id`), `event_chairs`, `tasks`.
- **Tables added:** chapter setting key `closeTaskTo` ('organiser-and-chairs', the default, or 'everyone-who-can-close'). The tasks are worked out when read, from columns the schema pull request adds.
- **Server functions:** `chapter-settings.change` accepts `closeTaskTo` · change-chapter-settings.
- **Queries:** `listOwnTasks` (`server/tasks.ts`) adds "Submit attendance for {event}" (the member is on the event's list, didn't check in, the event ended, no attendance submitted, not closed: the same members the event page offers Submit attendance to, so never anyone who `canCloseEvent`, who records themselves while closing) and "Close {event}" (from the day after the event: it's waiting to close and the member is its organiser or a chair, or anyone who `canCloseEvent` when `closeTaskTo` is 'everyone-who-can-close'). Each ticks itself off and shows under Done with when and who: Submit attendance once the member's `event_attendance` row exists (its `updated_at`, by them), Close once `events.closed_at` is set (by `closed_by_member_id`). There's no approve task: the Closing queue (#101) and the `event-to-approve` notification (#133) reach whoever can approve. A Submit attendance task whose attendance was decided first ticks itself off the same way, from the member's `event_attendance_decisions` row ("Done ..., when Priya Raman decided it": its `decided_at`, by `decided_by_member_id`).
- **Jobs:** `attendance-task-notice`, a `scheduled_job` at each event's end (at once for one already ended), made when an event is created, its time changes or someone is put on its list. It sends the "New task" notice (kind task-added) to the members who have the Submit attendance task. No prompt to close the event: #133 owns that.
- **Routes:** `/tasks`, home's My tasks; `closeTaskTo` on `/settings/chapter/events`.

#### #126 The dues task ticks itself off (switch `dues`)

- **Tables read:** `dues_terms`, `dues_amounts`, `member_dues`, `fees`, `member_fees`, `late_fees`, `dues_payments`, `tasks`, `task_completions`.
- **Tables added:** `tasks.how` check adds 'dues'; `tasks.dues_term_id` → terms, null, unique (one dues task per term).
- **Server functions:** `dues.set` creates or updates the term's dues task (audience: the account types with a `dues_amounts` row; due on `dues_terms.due_on`). A helper `syncDuesTask(tx, memberId, termId)` in `server/tasks.ts` writes or deletes the member's `task_completions` row from `loadAccounts` while the task is open. Every action that changes what a member owes or has paid calls it for the members it touches, since payments recorded before [#439](#439-record-a-payment-against-one-charge-switch-dues) still spread over the soonest-due charges until its contract migration: `dues.set`, `.record-payment`, `.edit-payment`, `.remove-payment`, `.add-fee`, `.edit-fee`, `.remove-fee`, `.change`, `.put-back`, and the late-fee job (#127).
- **Queries:** none new.
- **Routes:** none new.

#### #129 Budgets for groups and positions (switch `ledger`)

- **Tables read:** `ledger_entries`, `groups`, `positions`, `position_holders`, `grants`, `chapter_settings` (`chairRoleId`).
- **Tables added:**
  - `budgets`: `id`; `term_id` → terms; `group_id` → groups, `position_id` → positions, check `num_nonnulls(group_id, position_id) = 1`; unique (`term_id`, `group_id`) and (`term_id`, `position_id`); `name` text not null; `cents` integer check > 0; `holders_can_see` boolean default true ("The committee's chair" for a group's budget, "Whoever holds" the position for a position's); `exec_board_can_see` boolean default false; `created_by_member_id` → members set null; `created_at`. The unique (`term_id`, `group_id`) also serves reads by term, so there's no separate index on `term_id`.
  - `budget_audiences`: "People and groups" (`budget_id` → budgets cascade; one of `group_id`, `member_id`).
  - `ledger_entries.budget_id` → budgets, `on delete restrict`, null; index on `budget_id`.
- **Server functions** (`budgets.ts`):
  - `budgets.create({ id?, termId, groupId? | positionId?, name, cents, holdersCanSee?, execBoardCanSee?, people? })` · manage-the-ledger → inserts with "holders can see" ticked unless told otherwise, with who can see it saved in the same transaction.
  - `budgets.update({ budgetId, name, cents })`, `budgets.delete({ budgetId })` (its ledger entries stay, with no budget) · manage-the-ledger.
  - `budgets.set-audience({ budgetId, holdersCanSee, execBoardCanSee, people })` · manage-the-ledger, or the President in run.
  - `budgetAccessChanges(db, { treasurerPositionId, presidentPositionId })` → who would stop and start seeing every budget this term under those positions, leaving out anyone with manage-the-ledger. The President is the chapter setting `presidentPositionId`.
  - `ledger.add-entry` and `ledger.edit-entry` accept `budgetId` (direction 'out' only).
- **Queries:** `listBudgets(db, access, termId)` with spent, left and over; budgets the member isn't reached by aren't returned unless they're the Treasurer, the President or manage-the-ledger. A group budget's chair is whoever holds, in the budget's term, a position in that group with a `grants` row that term for the Chair role (`grants.position_id`, `grants.role_id`, `grants.term_id`). The Chair role is found by the chapter setting key `chairRoleId`, since admins can rename or delete roles; with no `chairRoleId`, or its role deleted, a group budget has no chair.
- **Waits on:** #417, which makes setup create the starter Chair role and write `chairRoleId`, and adds both once to a chapter that's already set up.
- **Routes:** `/money/budgets`, `/money/budgets/[id]`.

#### #133 Notifications about events, sign-ups, attendance and credit (switch `notifications`)

- **Tables read:** `events`, `event_sign_ups`, `event_chairs`, `credits`, `notification_choices`.
- **Tables added:** none.
- **Server functions:** none new: `events.update` (time or place changed), `events.cancel`, `events.delete` (#108), `events.close`, `events.approve-close`, `events.reopen` and `credit.add`/`credit.delete` call `sendNotification` with kinds event-moved, event-cancelled, event-deleted, attendance-approved, attendance-rejected, attendance-excused, credit-added, credit-removed and event-to-approve. Attendance and credit notifications go out when the close is approved: at `events.close` with `closeNeedsApproval` off, at `events.approve-close` with it on. event-to-approve goes to whoever `canApproveClose` (never the closer) when a close needs approval. The waiting-list and organiser-adds notifications (sign-up-confirmed) are #110's.
- **Outbox:** one row per cancellation (the existing cancellation email's, which now also makes each person's notification and skips the email for a member with notifications on who turned it off) and one per save that changes an event's time or place; each notifies everyone signed up, and a retry skips the people already emailed.
- **Jobs:** "waiting to close" (kind event-to-close) is a daily task in the sweep, not a `scheduled_job`: it reads the events that ended 1 day and 5 days ago (allowing 3 days for a missed sweep) and are neither closed nor cancelled, and tells whoever `canCloseEvent`, so a moved, closed or cancelled event needs nothing re-timed or deleted.
- **Routes:** none.

#### #134 Notifications about tasks and money (switch `notifications`)

- **Tables read:** `tasks`, `task_audiences`, `dues_terms`, `late_fees`, `notification_choices`.
- **Tables added:** none.
- **Server functions:** none new: `tasks.create` and audience changes notify the members added (kind task-added); late fees (#127) notify (kind late-fee).
- **Jobs:** a `scheduled_job` 7 days before each `dues_terms.due_on` (kind dues), made by `dues.set`, sent to members `loadAccounts` says still owe.
- **Routes:** none.

#### #135 Reminders and "you're behind" notices (switch `notifications`)

- **Tables read:** `events`, `event_sign_ups`, `tasks`, `task_completions`, `credits`, `requirement_targets`, `notifications`.
- **Tables added:** chapter setting key `behindEmailDays` (14). The schema pull request adds `events.reminder` (Kingsley, 2026-12-17): text not null default 'evening-before', check in ('none', 'evening-before', '24-hours-before', '2-hours-before'). Each reminder's `scheduled_job` key (`event-reminder:<eventId>`, `task-due:<taskId>`, `task-overdue:<taskId>`) and `notifications.key` (with the member id) make retries send once.
- **Server functions:** `chapter-settings.change` accepts `behindEmailDays` · change-chapter-settings. `events.create` and `events.update` accept `reminder` · as today; each makes, re-times or deletes the event's reminder job when `starts_at` or `reminder` changes. 'none' has no job, and a reminder whose time has passed when it's set isn't sent.
- **Jobs:** event reminders at the time `events.reminder` gives: 'evening-before' is 6 PM in the chapter's time zone the day before, or 2 hours before for an event that starts less than 24 hours after its `created_at`; '24-hours-before' and '2-hours-before' are exact. They go to the members signed up, under a new kind `event-reminder` in `server/notifications/kinds.ts` (its label and wording come from the Designer Agent: `DESIGN.md` has none yet); tasks 3 days before the due date and the day after it, to members not done; the daily sweep sends falling-behind as one weekly summary per member listing every requirement they're behind on (never in the first 3 weeks of term; `notifications.key = behind-week:<termId>:<memberId>:<week start>`), and the "You're behind" email `behindEmailDays` days before the term ends, once per member per term (`notifications.key = behind-email:<termId>:<memberId>`).
- **Routes:** none.

#### #137 Home page built from blocks (switch `home-page`)

- **Tables read:** `members` and each block's own tables.
- **Tables added:** `member_preferences` (shared piece G): primary key (`member_id` → members cascade, `name` text); `value` jsonb not null; `updated_at`.
- **Server functions:** `preferences.save({ name, value })` · any-member → upserts after validating `value` with the schema registered for `name` in `server/preferences.ts` (`home-blocks`: order and hidden block ids, at least one shown). The progress sort keeps `members.progress_sort` through `members.set-progress-sort({ sort })` · any-member (exists with #91, or add it here).
- **Queries:** `homeBlocks(db, access)`: the member's order, leaving out blocks whose feature is off (`isOn`); each block's own read (`memberProgress`, announcements, upcoming sign-ups, events they can sign up for).
- **Routes:** `/` (home), "Customize home" sheet.

#### #139 Shared file list (switch `shared-files`)

- **Tables read:** `shared_files`, `stored_files`.
- **Tables added:** `shared_files.thumbnail_file_id` → stored_files, null (HQ's picture of a PDF's first page); `STORED_FILE_KINDS` gains 'file-thumbnail' (code, in the slice).
- **Server functions** (`shared-files.ts`):
  - `shared-files.rename({ fileId, name })` · manage-shared-files.
  - `shared-files.remove({ fileId })` · manage-shared-files → deletes the row and its thumbnail's stored file; Drive unchanged.
  - `preferences.save` with `shared-files-view` ('list' | 'icons').
- **Queries:** `listSharedFiles(db, { search, kind, sort })` (every member), `sharedFileBySlug(db, slug)` for `?file=`; thumbnails from Google, the stored file, or the link preview image.
- **Routes:** `/files`, `/files?file={slug}` (preview dialog), `/files/manage`.

#### #140 Home blocks for tasks, dues and shared files (switch `home-page`)

- **Tables read:** `tasks`, `task_completions`, the member balance tables, `shared_files`.
- **Tables added:** none.
- **Server functions:** none.
- **Queries:** `listOwnTasks` (open ones, with due dates), `getWhatIOwe` (`server/dues.ts`), `listSharedFiles` newest first, each as a block in `homeBlocks`.
- **Routes:** `/`.

#### #141 Filter the member list, save filters (switch `member-filters`)

- **Tables read:** `members`, `member_account_types`, `position_holders`, `family_links`, `profile_answers`, `officer_table_views`.
- **Tables added:** `saved_filters` (landed in the schema pull request): `id`; `member_id` → members cascade (the officer who saved it); `name` text not null; `filter` jsonb not null; `created_at`; unique (`member_id`, lower(`name`)). The slice's one migration copies each officer's filters out of `officer_table_views.filters` into rows (an entry with no name or no filter object is left behind; of two names that are the same ignoring case, the first is kept), then drops that column: the contract step.
- **Server functions** (`server/actions/member-filters.ts`, behind `member-filters`): `members.save-filter({ id?, name, filter })`, `members.delete-filter({ filterId })` · any-member, own filters, and manage-the-roster in run. Saving without an `id` under a name the officer already has (ignoring case) replaces that filter and keeps its id; each writes one audit entry that names the filter, not its contents.
- **Queries:** `filterMembers(db, access, filter)` in `server/members/filter-members.ts`: the members the officer table shows for that filter, by applying the table's own `matches` to `loadOfficerTable`'s rows, so a saved filter and the table never disagree and a column the officer may not see can't narrow it (the table already loads every member for the browser, so this isn't a second set of rules in SQL). The Members directory has no saved filters and doesn't use it: it filters the roster it already has in the browser by PNM class, position and family only. `listSavedFilters(db, access)` in `server/members/saved-filters.ts`.
- **Routes:** `/members/manage` (officer table, Filter popover), `/members` (directory filter).

#### #142 Email to a chosen group (switch `group-email`)

- **Tables read:** `members`, `saved_filters`, `email_sends`.
- **Tables added:** `group_emails`: `id` (the form's key); `sent_by_member_id` → members set null; `subject` text; `body` text (sanitised HTML); `saved_filter_id` → saved_filters set null; `sent_at`; `recipient_count` integer; `skipped_bounced` integer. `group_email_audiences`: as `task_audiences` (`group_email_id` → group_emails cascade).
- **Server functions:** `group-email.send({ id, subject, body, audience?, savedFilterId? })` · email-a-group → resolves recipients (`server/audience.ts` or `filterMembers`), leaves out bounced and removed members, saves the row, queues one outbox job (`group-email:<id>`) that sends each copy with the member's name filled in and replies to the officer's contact email, recording each address in `email_sends`.
- **Queries:** `groupEmailPreview(db, access, audience)`: count and bounced members listed.
- **Routes:** `/group-email` (already in the menu).

#### #144 Daily shared-file check (switch `shared-files`)

- **Tables read:** `shared_files`, `event_minutes`, `google_connections`.
- **Tables added:** `shared_files.unavailable_at`, `shared_files.checked_at` timestamptz.
- **Jobs:** a daily sweep step checks each shared file and each minutes link (#145) with the one link check (shared piece F): Drive files by API key and resource key, other links through the safe link reader. Marks or clears `unavailable_at`; notifies the adder (kind file-stopped-opening), or everyone with manage-shared-files when the adder is removed. Google down: nothing marked, error to Sentry.
- **Routes:** none new.

#### #145 Meeting minutes as a linked Google Doc (switch `minutes`)

- **Tables read:** `events`, `event_chairs`, `google_connections`.
- **Tables added:** `event_minutes`: primary key `event_id` → events cascade; `drive_file_id` text not null; `resource_key` text; `url` text not null; `name` text not null; `file_modified_at` timestamptz; `linked_by_member_id` → members set null; `linked_at`; `unavailable_at`, `checked_at` timestamptz.
- **Server functions** (`events.ts`), in run: organiser, chairs or manage-shared-files:
  - `events.link-minutes({ eventId, url, pickedAccount? })` → runs the link check (a Google Doc, owned by the chapter's Workspace domain or in its shared drive, anyone with the link can open it), upserts, notifies everyone who can see the event (kind minutes-posted).
  - `events.unlink-minutes({ eventId })` → deletes; nobody notified.
- **Jobs:** the daily check (#144) reads the Doc's modified time; newer notifies (kind minutes-updated).
- **Queries:** `getEventMinutes(db, access, eventId)`, only when `canSeeEvent`.
- **Routes:** the Minutes box and "Link minutes" on `/events/[id]`.

#### #152 Report: attendance across events (switch `reports`)

- **Tables read:** `events`, `event_sign_ups`, `event_attendance_decisions`, `requirements`, `members`.
- **Tables added:** none.
- **Server functions:** `reports.download-attendance({ from, to, requirementId? })` · download-csvs, view-reports in run.
- **Queries:** `attendanceReport(db, access, { from, to, requirementId? })` in `server/reports.ts`: members against closed events in the range, each present (decision approved), excused (decision excused), absent (signed up, not cancelled, and neither) or blank (never signed up, or cancelled their sign-up).
- **Routes:** `/reports/attendance`.

#### #153 Reports: progress and who owes what (switch `reports`)

- **Tables read:** `credits`, `requirement_targets`, the member balance tables, `members`, `profile_answers`.
- **Tables added:** none.
- **Server functions:** `reports.download-progress({ termId, filters? })` · download-csvs, view-reports in run; `money.download-who-owes({ termId, filters? })` · download-csvs, manage-dues-and-fees in run (switch `dues`). `filters` is the screen's search and filters, so the file holds what the screen shows. Reads for the screens: `viewProgressReport({ termId })` · view-reports; `viewWhoOwes({ termId })` · manage-dues-and-fees (switch `dues`); `copyMemberContacts({ list, termId, field, filters? })` · view-reports for `member-progress` and `whos-behind`, manage-dues-and-fees for `who-owes` (switch `dues`, emails only).
- **Queries:** `progressReport(db, access, termId)` in `server/progress.ts` (every member who owes a requirement, or has credit on one, with `memberProgress`'s figures for each; `owedCents` only when `access` has manage-dues-and-fees); `whoOwesReport(db, access, termId)` in `server/dues.ts` (every member who owes, each charge with the payments toward it, and the dues a money officer changed, `by` and `note` only for money officers; `listWhoOwes` is unchanged); `copyContacts(db, access, { list, termId, field, filters? })` and `copyableFields(db, access, memberIds, fields)` in `server/reports.ts` (every listed member's email or phone the officer may see, by the profile field's visibility). The search and filters are `lib/report-filters.ts`, one definition for the screen, the file and the copy.
- **Payments by charge:** each payment is shown under the charge it was recorded for, oldest first; `paymentsByCharge` in `server/dues.ts` lists them, and they add up to the charge's paid amount.
- **Routes:** `/reports/progress` (the term in `?term=`); Who owes what on `/money`.

#### #154 Report builder and #155 Charts (switch `report-builder`)

- **Tables read:** each subject's tables: `members` and `profile_answers`, `credits`, `events`, `event_attendance_decisions`, the member balance tables.
- **Tables added:** `saved_reports`: `id`; `member_id` → members cascade (owner); `name` text not null; `subject` text check in ('members', 'credit', 'events', 'attendance', 'money'); `term` text not null default 'current' ('current', 'all', or a term id); `columns` jsonb not null; `filters` jsonb not null; `view` text not null default 'table' check in ('table', 'bar', 'line'); `chart` jsonb (the "shows" and "for each" columns); `shared` boolean not null default false; `created_at`, `updated_at`. A report is its saver's until they share it; a shared one shows to everyone with view-reports.
- **Server functions:** `reports.save({ id?, name, subject, term, columns, filters, view, chart?, shared })`, `reports.rename({ reportId, name })`, `reports.delete({ reportId })` · view-reports, and in run changing, renaming or deleting a saved report needs its saver or an admin (anyone else saves a copy); `reports.download-custom({ reportId? , definition })` · download-csvs.
- **Queries:** `REPORT_COLUMNS` in `server/report-builder.ts`: per subject, each column's label, type and the permission it needs (private profile fields, dues-change notes only for money officers); `runReport(db, access, definition)` refuses a column the officer can't see, and leaves those columns out of a report someone else shared; the attendance subject marks each member as #152 does. `listSavedReports(db, access)`: the officer's own and every shared one.
- **Routes:** `/reports/custom`, `/reports/new`, `/reports/[id]`.

#### #185 Weekly email of the coming week's events (switch `notifications`)

Built on the paused branch `feat/185-weekly-events-email`; the slice reuses it.

- **Tables read:** `events`, `event_sign_ups`, `members`, `notification_choices`, `chapter_settings` (time zone).
- **Tables added:** none. The kind `weekly-events` is email only (`emailOnly` in `server/notifications/kinds.ts`), on to start.
- **Server functions:** `notification-settings.choose` refuses a push choice for an email-only kind.
- **Jobs:** a daily task in `server/email/weekly-events.ts` schedules the coming Sunday's 6:00 PM job (chapter time, key `weekly-events:<date>`); its handler emails each member the events they may join next week (`server/audience.ts`), their sign-ups first, through the outbox, skipping members with nothing to show or who turned it off.
- **Routes:** the Notifications settings row; the existing `/unsubscribe/[token]` and its one-click route turn the kind off.

#### #193 Announcement banners and pop-ups (switch `announcements`)

- **Tables read:** `announcements`.
- **Tables added:**
  - `announcements` gains `banner_text` (≤ 120), `banner_tone` check in ('urgent', 'warning', 'notice'), `banner_from`, `banner_until`, `popup_title`, `popup_text`, `popup_from`, `popup_until`; checks that each group is all set or all null, and each `until` is after its `from`. Partial indexes on `banner_until` and `popup_until` where not null.
  - `announcement_dismissals`: primary key (`announcement_id` → announcements cascade, `member_id` → members cascade); `banner_closed_at`, `popup_seen_at`.
- **Server functions:** `announcements.post`/`.update` accept the banner and pop-up fields; `announcements.close-banner({ announcementId })`, `announcements.mark-popups-seen({ announcementIds })` · any-member, in the audience. An urgent banner's notification is marked to push (#146).
- **Queries:** `liveBanners(db, access)` and `unseenPopups(db, access)`: in the member's audience (the executive board kind: the board and admins), window includes now, not dismissed. Read by the shell layout; no job runs on the windows.
- **Routes:** the shell layout (banner area, pop-up window); the form on `/announcements/manage`.

#### #439 Record a payment against one charge (switch `dues`)

Each payment is for one charge: a term's dues, one fee or one late fee (Kingsley, 2026-12-17). Several payments on one charge are fine. Payments recorded before this have no charge. Two pull requests: recording with a charge, then the contract migration.

- **Tables read:** `dues_terms`, `dues_amounts`, `member_dues`, `fees`, `member_fees`, `late_fees`, `dues_payments`.
- **Tables added:** none. The schema pull request adds `dues_payments.dues_term_id`, `fee_id` and `late_fee_term_id`, at most one set, with no charge on the payments already recorded.
- **Server functions** (`dues.ts`, permission manage-dues-and-fees):
  - `dues.record-payment({ id?, memberId, charge: { kind: 'dues', termId } | { kind: 'fee', feeId } | { kind: 'late-fee', termId }, amount, paidOn, note })` → sets the charge's column; refuses more than is left on that charge.
  - `dues.edit-payment` keeps the payment's charge and refuses more than is left on it.
  - `dues.remove-fee`, `dues.change` and removing a late fee refuse a charge that payments are for, with the message `refuseCredit` gives today ("... has paid ... toward these. Remove a payment first."), so the foreign key never throws.
- **Queries:** `loadAccounts` (`server/dues.ts`) counts each payment toward its own charge, then spreads payments without a charge oldest-first over what's left, as today. `Payment` gains its charge's kind, id and name, so the member's history says what each payment was for. The dues task (#126) and late fees (#127) read the term's dues through it, so a payment for a fee never leaves dues short.
- **Contract migration**, the ticket's second pull request: once the first has deployed, and before the Stage 4 squash, one migration splits each payment without a charge along the same oldest-first order into one row per charge it covers (the first keeps the payment's id; each copies `paid_on`, `note`, `recorded_by_member_id` and `recorded_at`), then changes the check to `num_nonnulls(dues_term_id, fee_id, late_fee_term_id) = 1`; `loadAccounts` drops the spreading in the same pull request. `refuseCredit` keeps what's paid at or under what's owed, but changing a member's account type isn't refused yet, so two cases are possible. Money past everything a member owed goes on their last charge in that order, so their balance doesn't change. A member who was never charged anything has nowhere to put an older payment, so it keeps no charge: the new check is added `NOT VALID` and validated only when no such payment is left, and every payment saved from then on names one charge. Splitting along today's order keeps every balance and every charge's paid amount as members see them now. Its test records payments without a charge, migrates, and checks each charge's paid amount matches what `loadAccounts` showed before.
- **Routes:** `/money/members/[id]` and the Record payment dialog (`app/(app)/(shell)/money/dialogs.tsx`), which asks what the payment is for.

### Data and API: milestone 4

#### #103 Leaderboards (switch `leaderboards`)

Built on the paused branch `feat/103-leaderboards`; the slice reuses it.

- **Tables read:** `credits`, `requirements`, `requirement_terms`, `requirement_targets`, `members`, `member_account_types`.
- **Tables added:** none.
- **Server functions:** none.
- **Queries:** `leaderboardRequirements(db, termId)` and `loadLeaderboard(db, access, { termId, requirementId })` in `server/leaderboard.ts`, ranking in `lib/leaderboard.ts`: every member owing the requirement that term with their credit (capped as progress caps it), shared ranks, no-credit members last; by PNM class, average, total and count.
- **Routes:** `/leaderboards?term=&requirement=`.

#### #110 Waiting list (switch `waiting-list`)

- **Tables read:** `events`, `event_sign_ups`, `chapter_settings`.
- **Tables added:** `event_waitlist`: primary key (`event_id` → events cascade, `member_id` → members cascade); `joined_at` not null (the order); `ask_first` boolean not null default false; `offered_at`, `hold_until` timestamptz. Index on (`event_id`, `joined_at`). Chapter setting keys `waitlistAskFirst` (false), `waitlistHoldHours` (3), `wakingHoursStart` ('08:00'), `wakingHoursEnd` ('22:00').
- **Server functions** (`server/actions/waitlist.ts`, re-exported from `events.ts`; the rules in `server/waitlist.ts`):
  - `events.join-waitlist({ eventId, askFirst })`, `events.leave-waitlist({ eventId })` · in run `mayJoinEvent`, event full, sign-ups not closed. `askFirst` is kept only while `waitlistAskFirst` is on.
  - `events.accept-spot({ eventId })`, `events.decline-spot({ eventId })` · the member holding the spot (also the notification's buttons, through `server/notifications/effects.ts`). An expired or declined holder leaves the waiting list.
  - `events.add-to-list({ eventId, memberIds })`, `events.remove-from-list({ eventId, memberId })` · anyone with edit access, at any time until the event closes; adding may go past the limit and moves nobody in; someone added leaves the waiting list. Each is told (Sign-up confirmed, or `taken-off-list`).
  - `chapter-settings.waiting-list({ askFirst, holdHours?, waking? })` · change-chapter-settings. `holdHours` is 1 to 48 and may be fractional (1.5); `waking` ends after it starts. The page sends both only while Ask me first is ticked. A change applies to holds that start after it.
  - Every change to an event's spots locks its `events` row first (`select … for update`), so two at once are counted one after the other and never go past the limit. A held spot counts as taken.
  - A spot opening (`events.cancel-sign-up`, an organiser removing someone, the limit raised) runs `fillSpot(tx, eventId)` until sign-ups close (`sign_ups_lock_at`, or the event's start): the next member moves onto the sign-up list at once and is told (Kingsley, 2026-12-17). With `waitlistAskFirst` on, a member who chose ask-me-first instead gets `hold_until` counted in waking hours, never past sign-ups closing, and a `scheduled_job` at that slot (kind spot-opened); inside the last 3 hours before sign-ups close everyone is moved at once. With nobody waiting, the spot is open to anyone allowed to sign up. Guests have no waiting list.
- **Jobs:** `waitlist-hold:<eventId>:<memberId>` at `hold_until`: unanswered, passes the spot to the next.
- **Queries:** the event page shows the member's place and any held spot.
- **Routes:** `/events/[id]`; the setting on `/settings/chapter/events` (admins).

#### #111 Linked events (switch `linked-events`)

- **Tables read:** `events`, `event_credits`, `event_attendance_decisions`.
- **Tables added:** `event_links`: `id`; `name` text; `created_by_member_id` → members set null; `created_at`. `events.link_id` → event_links set null; index on `link_id`.
- **Server functions:**
  - `events.link({ eventIds, name, linkId? })` makes a set or adds parts to one; `events.unlink({ eventId })` takes a part out · in run `canEditEvent` on every part.
  - `recomputeLinkedCredit(tx, linkId)` in `server/closing.ts`, under a lock on the `event_links` row: deletes the set's `source = 'linked'` rows; then, when every part that isn't cancelled is closed and approved (`close_approved_at` set), gives each member who attended every such part (decision approved, or excused, which counts as attended) one `credits` row per `event_credits` row of each part they were approved for, `source = 'linked'`. Members missing a part get none from any part, and parts' own credit isn't given separately. `events.link`, `events.unlink`, and `events.close`, `events.approve-close`, `events.reopen`, `events.cancel` and `events.delete` on a part all call it, so cancelling or deleting a part shrinks the set and adding one grows it.
- **Queries:** the event page lists the other parts and the member's standing.
- **Routes:** a "Linked events" section on `/events/[id]/edit`.

#### #112 Carpools (switch `carpools`)

Built on the paused branch `feat/112-carpools`; the schema pull request takes its tables as they are, and the slice reuses the branch without its migration.

- **Tables read:** `events`, `event_sign_ups`, `members`.
- **Tables added:**
  - `event_cars`: primary key (`event_id` → events cascade, `driver_id` → members cascade); `seats` 1 to 20; `leaving_from` text; `leaving_at` smallint (minutes after midnight on the chapter's clock, 0 to 1439); `created_at`.
  - `event_car_riders`: primary key (`event_id` → events cascade, `member_id` → members cascade); `driver_id` null; `dropped_by_id` → members cascade; foreign key (`event_id`, `driver_id`) → `event_cars` cascade; check that exactly one of `driver_id` and `dropped_by_id` is set. A rider whose driver stopped keeps who stopped, and no car, until they take another seat.
- **Server functions** (`carpools.ts`, any-member, signed up and not cancelled, checked in run): `carpools.offer-to-drive({ eventId, seats, leavingFrom?, leavingAt? })`, `carpools.change-seats` (not below riders), `carpools.take-seat({ eventId, driverId })` (locks the car, refuses when full: "That seat was just taken."), `carpools.leave-car`, `carpools.stop-driving` (riders' seats become dropped; they're told with the `driver-stopped` happening under the sign-ups kind). `events.cancel-sign-up` also stops driving or leaves the car.
- **Queries:** `server/carpools.ts`: an event's cars, the member's own standing for the event page's row. Closing (#97) starts `drove` from `event_cars`.
- **Routes:** `/events/[id]/carpools`; the Carpools row on `/events/[id]`.

#### #131 Chapter store (switch `store`)

Built on the paused branch `feat/131-chapter-store` (commit 35d93233 and after); the schema pull request takes its tables as they are, and the slice reuses the branch without its migration. Store orders stay out of `loadAccounts` and the ledger ([Money](#c-money-three-books-one-balance)).

- **Tables read:** `members`, `stored_files`, `chapter_settings`.
- **Tables added:**
  - `store_items`: `id` (the form's key); `name`; `description`; `photo_file_id` → stored_files set null; `hidden` boolean default false (shown only to whoever runs the store, and can't be ordered); `created_at`. An item with orders is hidden, never deleted.
  - `store_item_sizes`: `id`; `item_id` → store_items cascade; `size` text ('' for a one-size item); `price_cents` > 0; `position` smallint; unique (`item_id`, `size`).
  - `store_orders`: `id` (the form's key); `number` integer identity from 1001, unique (what the member writes in their payment's note); `member_id` → members cascade; `item_id` → store_items; `item_name`, `size`, `quantity` > 0 and `total_cents` > 0, copied when ordered so a later item change never changes an order; `status` 'not-paid', 'paid' or 'picked-up'; `ordered_at`, `paid_at`, `picked_up_at`. Indexes on `member_id` and `item_id`.
  - Chapter setting key `venmoAccount`.
- **Server functions** (`store.ts`, permission manage-the-store unless marked: a new `p("manage-the-store", "Manage the store", "Money", ["treasurer"])` in `server/permissions/list.ts`, no schema; Decisions needed, question 39): `store.create-item({ id, name, description?, photoFileId?, sizes })`, `store.update-item`, `store.delete-item` (refused once it has orders), `store.place-order({ id, itemId, size, quantity })` · any-member (at most 20), `store.mark-paid` (tells the member, kind `store-order` with the happening `store-order-paid`), `store.mark-not-paid`, `store.mark-picked-up`, `store.mark-not-picked-up` (one order or several), `store.set-venmo-account`.
- **Queries** (`server/store.ts`): the items a member sees (hidden ones only for manage-the-store), one item, one order (its member or manage-the-store), the orders list filtered by status, the member's own orders. `/owe` lists unpaid orders apart from dues.
- **Routes:** `/store`, `/store/new`, `/store/[id]`, `/store/[id]/edit`, `/store/orders/[id]`; the Venmo account on `/settings/chapter/money`.

#### #146 Push notifications (switch `push-notifications`)

- **Tables read:** `notification_choices`.
- **Tables added:** `push_subscriptions`: `id`; `member_id` → members cascade; `endpoint` text unique; `p256dh` text; `auth` text; `created_at`; `last_used_at`.
- **Server functions:** `push.subscribe({ endpoint, keys })`, `push.unsubscribe({ endpoint })` · any-member.
- **Jobs:** `sendNotification` queues an outbox `push` job when the member chose push for the kind (or the announcement has an urgent banner); the handler sends with `web-push` and deletes subscriptions answered 404 or 410.
- **Routes:** `/settings/notifications` (turn on push); the service worker from #52.

#### #147 Form builder, #148 Sections and branching, #149 Reviewing submissions, #150 File questions (switch `form-builder`)

- **Tables read:** `tasks`, `task_audiences`, `position_holders`, `stored_files`.
- **Tables added:**
  - `tasks.how` check adds 'form'; `tasks.delete_uploads` text not null default 'after-approval' check in ('after-approval', 'when-task-closes'); `tasks.approver_member_id` → members set null (the one person told of new answers, chosen among those with approve-form-answers).
  - `task_form_sections` (#148): `id`; `task_id` → tasks cascade; `position` smallint; `title` text; `next_section_id` → task_form_sections set null (null: submit).
  - `task_questions`: `id`; `task_id` → tasks cascade; `section_id` → task_form_sections cascade, null; `position` smallint; `kind` check in ('short', 'paragraph', 'choice', 'checkboxes', 'dropdown', 'date', 'file'); `label` text not null; `required` boolean; `options` jsonb `{ help?, choices?: [{ label }] }` (the question's help text, which has no column of its own, and its choices, and per choice its "go to section" for #148).
  - `task_submissions`: primary key (`task_id` → tasks cascade, `member_id` → members cascade); `answers` jsonb not null (by question id: text, a "yyyy-mm-dd" date, the chosen option's label, or for checkboxes the list of ticked labels; a file answer keeps its stored file id and name, so the name stays after the file is deleted); `state` check in ('submitted', 'approved', 'sent-back'); `submitted_at`; `decided_by_member_id` → members set null; `decided_at`; `note` text.
  - Uploads are `stored_files` with kind task-upload, `belongs_to_type = 'task-submission'`, `belongs_to_id = '<taskId>:<memberId>'`.
- **Server functions** (`tasks.ts`):
  - `tasks.save-form({ taskId, sections, questions })` · create-tasks → replaces the form, also once members have answered: answers to a question that stays are kept by its id, and a removed question's answers go with it; refuses a branch to an earlier section.
  - `tasks.submit-form({ taskId, answers })` · any-member, the task is for them, not approved, not closed → validates required questions on the path taken, upserts the one submission, deletes a replaced file, notifies the approver (kind form-to-approve).
  - `tasks.approve-submission({ taskId, memberId })` → `task_completions` row, state approved, deletes the member's uploads when `delete_uploads` is after-approval, notifies (kind form-approved). `tasks.send-back-submission({ taskId, memberId, note })` → state sent-back, notifies (kind form-sent-back). Both · approve-form-answers, whoever the named approver is; `decided_by_member_id` and `decided_at` record who decided.
  - `tasks.download-submissions({ taskId })` · download-csvs.
- **Jobs:** the daily sweep deletes task uploads of closed tasks set to 'when-task-closes'.
- **Queries:** `getTaskForm(db, access, taskId)`, `getOwnSubmission`, `listSubmissions(db, access, taskId)`; upload download links through `getDownloadLink` for the member and the approvers only.
- **Routes:** `/tasks/[id]/form` (builder), `/tasks/[id]/answer` (member), `/tasks/[id]/members` (submissions table and review).

#### #190 Upload shared files straight to the chapter's Drive (switch `shared-files`)

- **Tables read:** `google_connections`, `chapter_settings`, `shared_files`.
- **Tables added:** `google_connections.account` check adds 'files'; chapter setting key `sharedFileUploadFolderId`; `shared_files.uploaded` boolean not null default false (HQ made it in Drive, so "Upload a new version" is offered).
- **Server functions:** `shared-files.start-upload({ name, size, contentType })` · manage-shared-files → refuses kinds and sizes outside the list, starts a Drive resumable session as files@ (with the `Origin` header), returns its address; `shared-files.finish-upload({ driveFileId, name })` → sets "anyone with the link", inserts the `shared_files` row, notifies every member (kind file-added); `shared-files.cancel-upload({ driveFileId? , sessionUrl })` → deletes the half-made file; `shared-files.new-version({ fileId, ... })` → a resumable update of the same Drive file, no notification. `system.upload-settings` gains the folder.
- **Routes:** the "Upload" side of "Add file" on `/files/manage`; `/system/settings/uploads`.

### Data and API: after launch

#### #194 Chapter blog (Spring, no milestone)

Designed now so the launch schema leaves room for it, built in Spring and not in this build plan's schema pull requests. Tables, when it's built: `blog_posts` (author, title, slug unique, cover file and description, excerpt, body, who can read, state draft/submitted/scheduled/published, `publish_at`, `published_at`, `edited_at`, `featured_at`, meta description, sharing image, comments off, a pending edit's fields), `blog_post_versions` (kept 90 days after publishing), `blog_categories` (name unique, order), `blog_post_categories`, `blog_tags` on the post as a text array with a GIN index, `blog_likes` and `blog_comment_likes`, `blog_comments` (one level of replies), `blog_post_views`. Actions under `blog.*`; permission publish-blog-posts (exists); the RSS and JSON files rebuilt to public R2 by an outbox job.
