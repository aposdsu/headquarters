# HQ's data model

Every table HQ has, what each one is for, the server functions that change them, and what each open ticket in milestones 2 to 4 will add. Written 2026-12-17 against `main` at `fa573853` (76 tables in `server/db/schema.ts`), plus the tables in open pull requests, marked **landing**.

Words follow `GLOSSARY.md`. Decisions behind the model are in `docs/adr/`, mainly 0003 (one copy of HQ per chapter), 0004 (the database's free hours), 0005 (background jobs), 0010 (permissions), 0011 (actions), 0013 (feature switches) and 0017 (requirements last across terms).

## The rule

**A pull request that adds or changes a table, a column or a constraint follows this doc, or updates this doc in the same pull request.** That means: it uses the shared pieces below instead of building its own, puts its table in the area that owns it, and, if the ticket needs something this doc doesn't plan for, changes the plan here so the next ticket sees it. The reviewer checks the schema diff against this file. A change to an area's actions (a new action, a renamed one) updates that area's action list too.

## Contents

1. [Conventions every table follows](#conventions-every-table-follows)
2. [Shared pieces: build each once](#shared-pieces-build-each-once)
3. [Members and access](#1-members-and-access) (28 tables)
4. [Requirements, credit and tasks](#2-requirements-credit-and-tasks) (9)
5. [Events](#3-events) (8)
6. [Calendar](#4-calendar) (7)
7. [Money](#5-money) (6)
8. [Files](#6-files) (4)
9. [Notifications and email](#7-notifications-and-email) (5)
10. [System](#8-system) (9)
11. [Landing: tables in open pull requests](#landing-tables-in-open-pull-requests)
12. [What each open ticket adds](#what-each-open-ticket-adds)
13. [Conflicts and open questions for the tech lead](#conflicts-and-open-questions-for-the-tech-lead)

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

Grants, feature switches, tasks, events, profile fields and announcements all say "these account types, groups, positions or members". Today that's stored three ways and worked out five ways:

| Stored as | Tables | Worked out by |
|---|---|---|
| One row per target, `num_nonnulls(account_type_id, group_id, position_id, member_id) = 1` | `grants`, `feature_switch_audience`, `task_audiences` | `server/permissions/check.ts`, `server/roles.ts` `audiences`, `server/features/store.ts` `loadAudience`, `server/tasks.ts` `memberReach` |
| jsonb `{ accountTypeIds, groupIds, positionIds }`, null for everyone | `events.who_can_see`, `events.who_can_sign_up`, `profile_fields.audience` | `lib/audience.ts` + `server/events.ts` `inAudience`/`audienceReach`, `server/free-time.ts` `resolveAudience`, `server/profile-fields.ts` `canSee` |
| jsonb tagged union with `kind` (everyone, executive board, account types, custom with members) | `announcements.audience` (landing) | `server/announcements.ts` `audienceMembers` (landing), on top of `server/free-time.ts` `resolveAudience` |

The plan from here:

- **Storing.** A new audience is a child table `<thing>_audiences` with one row per target and the same `num_nonnulls` check as `task_audiences`. No rows means "everyone" only where the thing says so; otherwise at least one row is required. Rows can be joined, indexed and checked by foreign keys, and "which tasks reach this member" is one query. Existing jsonb columns stay as they are until a ticket has another reason to touch them; there's no migration for its own sake before launch.
- **Working out.** One module, `server/audience.ts`, answers both questions every feature asks: *who does this audience reach in term T* (a set of member ids) and *does it reach this member* (from their `Access`). Everything above moves onto it as it's next touched, and every new ticket uses it from the start. `lib/audience.ts` stays the browser-safe half (reach keys, the event form's checks).
- **What a target means.** A group reaches the holders of its live positions that term; a position reaches its holders that term; a member reaches themself; the executive board is the group with `is_executive_board`. An account type reaching the types that build on it is **not settled**: permissions and tasks count them, events and free time don't (conflict 1 below). The module will do one thing, once that's decided.
- **Removed members** (`members.removed_at`) are never reached.
- **Saved filters** (#141) aren't a kind of target. Choosing one in a picker adds the members it matches at that moment as member targets; a group email (#142) reads the filter when it sends.

### B. Feature gating

Only `server/features/`: `isOn` and `featureGate` (`check.ts`, `gate.ts`), `requireFeature` for pages (`page.ts`), `feature:` on `defineAction`, and `feature:` on a menu entry in `server/menu.ts`. Home blocks (#137), notification kinds and menu entries all ask `isOn`. A new feature adds its name to `server/features/list.ts`; nothing else decides whether a feature is on.

### C. Money: three books, one balance

| Book | What it answers | Tables | Read through |
|---|---|---|---|
| **Member balance** | What one member owes the chapter | `dues_terms`, `dues_amounts`, `member_dues`, `fees`, `member_fees`, `late_fees` (landing), less `dues_payments` | `loadAccounts` in `server/dues.ts` (payments go toward the oldest charge first) |
| **Ledger** | Cash the chapter took in or paid out | `ledger_entries` (landing) | `server/ledger.ts` (landing) |
| **Budgets** | What a group or position may spend in a term, and what's left | `budgets` (planned, #129), spending = its `ledger_entries` | planned `server/budgets.ts` |

- Every new kind of charge to a member joins `loadAccounts` and nothing else: reports (#153), home (#140), the dues task (#126), money notifications (#134) and late fees (#127) read balances only through it.
- Budget spending is a ledger entry with a `budget_id` (#129), not a second spending table.
- Dues payments and store orders are not copied into the ledger by themselves; #128 decided this for dues, and the store follows it.
- HQ never records more paid than owed, so a balance is never a credit.

### D. Credit from events

`credits` is the only place progress comes from; progress is added up when read, never stored. Closing (#97) and linked events (#111) write credit rows, so `credits` gains:

- `event_id` (uuid, references `events`, `on delete cascade`): the event the credit came from; null for credit added by hand.
- `source` (`'hand' | 'event' | 'linked'`, default `'hand'`): reopening an event deletes exactly `source = 'event' and event_id = <it>`; reopening a part of a linked set deletes exactly its `'linked'` rows. Hand credit is never touched.

Who attended is decided in one table, `event_attendance_decisions` (#97), that reports (#152), percentage progress (#98), "Attended / Didn't attend" (#398) and HQ's own tasks (#102) all read.

### E. Is a task done

`task_completions` answers "is it done" for every task stored in `tasks`, however it's done: ticked by the member (now), approved form (#147, #149), covered dues (#126), a completed transition (#92). The action that makes it true writes the row in its own transaction, and the action that makes it false deletes it, while the task is still open. HQ's own to-dos (#102: submit attendance, close this event) aren't rows in `tasks`: they're worked out from the event's state when the task list is read, so they can't drift from it.

### F. Links to files elsewhere

`shared_files` (landing, #138) holds a link HQ checked anyone can open: a Drive file's id, resource key and dates, or another link's address, title, kind and site. `event_files` holds an event's links and uploads, and meeting minutes (#145) will hold a Doc link. All three are checked by **one** function, the link check in `server/links/` (#192's safe reader plus the Drive API-key read, #143), and the daily check (#144) runs over all three. Each keeps its own table because who can see it differs: every member sees shared files, only people who can see an event see its files and minutes.

### G. Member preferences

A member's own display choices are small and many: `officer_table_views`, `member_calendar_views` (landing), `hidden_calendars`, `hidden_chapter_calendars` (landing), `member_calendar_adding`, `members.progress_sort`. New ones (home block order #137, shared-file view #139) go in **one** table instead of a table each:

`member_preferences` (`member_id` → members cascade, `name` text, `value` jsonb, primary key (`member_id`, `name`)), with each `name` and its zod schema listed in `server/preferences.ts`. Saving one is the action `preferences.save` (permission `any-member`), which validates the value against its name's schema. Existing tables stay; the next ticket that touches one may move it.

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

**`members`**: a person on the chapter's records, signed in or not. Owner: `server/actions/members.ts`. Key columns: names (`first_name`, `last_name`, `middle_name`, `preferred_first_name`; read through `server/members/name.ts`), `pronouns`, `email` (unique, case-insensitive), `email_bounced_at`, `phone`, `birthday_month`/`birthday_day`, `apoonline_id` (unique, for the import), `imported_pnm_class`, `onboarding_step` (1 to 3, or null), `account_id` (unique), `progress_sort`. Relations: one optional account; nearly every other table points here. Delete: never deleted. `removed_at`/`removed_by_member_id` take them off the roster and out of sign-in (restorable); `deleted_at`/`deleted_by_member_id` erase their personal details, keep the name and also remove them. `audit_log.actor_member_id` is `on delete restrict`, so a member who made changes can't be hard-deleted.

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

**`position_overrides`**: one permission added to or taken away from a position's holders, with no term. Key: (`position_id`, `permission`) unique, `effect` 'add' | 'take-away', `set_by_member_id`, `set_at`. Delete: hard.

**`admins`**: the admin role, by name, no term. Primary key `member_id`; `added_by_member_id`, `added_at`. Delete: hard, refused if nobody could change permissions afterwards (`lastAdminCheck`).

**`system_grants`**: what the system admin gives an admin beyond the admin role (seeing System, changing feature switches). Primary key (`member_id`, `permission`). Not on the Permissions page.

**`invitations`**: one invitation per invited member, made with the member record. Key: `member_id` (unique), `token_hash` (SHA-256, never the token), `sent_at`, `expires_at`, `accepted_at`, `invited_by_member_id`. Sending again replaces the link. Owner: `server/actions/invitations.ts`.

**`profile_fields`**: the fields a profile shows, in order. Built-in fields have a `key` and can't be renamed, moved or deleted. Key: `name`, `kind` (short-text, paragraph, date, choice), `options`, `visibility` (everyone, some, officers, private), `audience` (jsonb, see [Audiences](#a-audiences-who-something-is-for)), `who_decides` (chapter, member), `who_edits` (member-and-officers, only-officers, nobody), `ask_during_onboarding`, `sort_order`. Delete: hard, cascading answers.

**`profile_answers`**: a member's answer and their own visibility choice. Primary key (`member_id`, `field_id`). Built-in name, pronouns, phone, email and birthday keep their values on `members`; their rows here hold only the choice.

**`member_notes`**: dated notes on a member's timeline for officers who manage the roster. Id is the form's key. Never edited: deleted and written again.

**`officer_table_views`**: each officer's columns, rows per page and saved filters on the officer table. Primary key `member_id`. Saved filters are jsonb here; #141 decides whether they move to a table (see its row below).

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
- **setup** (`setup.ts`, feature `chapter-setup`): `setup.choose-leaders`, `setup.finish` · change-permissions.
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

**`requirement_targets`**: what members of an account type owe in a term ("required amount"). Primary key (`requirement_id`, `term_id`, `account_type_id`). A type with no row takes the type it builds on.

**`requirement_overrides`**: one member's lowered amount for a requirement in a term, with the reason only officers see ("adjusted"). Primary key (`requirement_id`, `term_id`, `member_id`).

**`tasks`**: admin work members must get done by a date in a term. Owner: `server/actions/tasks.ts`. Key: `title`, `instructions`, `term_id`, `due_on`, `how` ('tick' now; 'form', 'dues', 'transition' planned), `created_by_member_id`. Closed is worked out when read: the later of `due_on` and the term's last day. Delete: hard, cascading.

**`task_audiences`**: who a task is for, one target per row, read as of the task's term (see [Audiences](#a-audiences-who-something-is-for)). Account types reach the types that build on them.

**`task_completions`**: a member's task is done. Primary key (`task_id`, `member_id`), `done_at`. Unticking deletes it. See [Is a task done](#e-is-a-task-done).

### Actions

- **requirements** (`requirements.ts`, feature `requirements`): `requirements.create`, `.update`, `.delete`, `.set-targets`, `.set-override`, `.remove-override` · set-requirements.
- **credit** (`credit.ts`, feature `requirements`): `credit.add`, `credit.delete` · add-credit-by-hand.
- **progress** (`progress.ts`, feature `requirements`): reads `viewMemberProgress`, `viewRequirementProgress` · any-member, checked in run.
- **tasks** (`tasks.ts`, feature `tasks`): `tasks.create`, `tasks.update`, `tasks.delete` · create-tasks; `tasks.mark-done`, `tasks.mark-not-done` · any-member (a task that's for them); reads `countAudience`, `viewManagedTasks`, `describeAudienceChange` · create-tasks, `viewOwnTasks` · any-member.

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

**`events`**: a chapter event. Owner: `server/actions/events.ts`. Key: `title`, `starts_at`/`ends_at` (UTC; `all_day` runs midnight to midnight in the chapter's time zone), `locations` (jsonb list), `description` (sanitised HTML), `who_can_see`/`who_can_sign_up` (jsonb audiences, null for everyone), `organiser_member_id`, `volunteer_chairs`, `attendance_limit`, `sign_ups_open_at`/`sign_ups_lock_at`, `closed_at`, check-in settings (`check_in_opens`, `check_in_closes`, secret `check_in_key` never sent to a browser, `check_in_latitude`/`longitude`), `calendar_id` (null: its main requirement's), `series_id`, `changed_alone`, `created_by_member_id`, `updated_at`. Landing: `cancelled_at`, `cancelled_by_member_id`, `cancel_message`. Delete: hard (#108, landing), cascading every `event_*` table; Google copies are removed through the outbox from `google_event_copies`, which outlives the row.

**`event_credits`**: what the event gives, per requirement: for attending (position 0 is the **Main requirement**), for running it (organiser and chairs) and for driving. Primary key (`event_id`, `kind`, `position`), `amount` ≥ 0.

**`event_chairs`**: the event's chairs, named or volunteered. Primary key (`event_id`, `member_id`), `volunteered`.

**`event_sign_ups`**: members on the **Sign-up list**. Primary key (`event_id`, `member_id`), `note`, `note_for_everyone`, `cancelled_at`. Nobody is taken off: cancelling marks the row, signing up again clears it. Guests aren't here (see #121).

**`event_check_ins`**: who checked in, once each. Primary key (`event_id`, `member_id`), `method` ('qr', 'hand'; #107 adds 'photo'), `at`, `by_member_id`. Checking in also puts the member on the sign-up list.

**`event_attendance`**: a member's **Attendance** report waiting for the closer: a `summary`, or `arrived`/`left_at` clock times, never both. One row per member, latest only. It never gives credit by itself.

**`event_files`**: flyers, documents and photos: an upload (`stored_file_id`) or a checked link (`url`, `name`, `site`), never both; `photo` for images added after the event started.

### Actions

- **events** (`events.ts`, feature `events`): `events.create` (createEvent) · create-events; `events.update` · in run (organiser, chairs, create-events), with a scope for series dates; `events.sign-up`, `events.cancel-sign-up`, `events.save-sign-up-note`, `events.volunteer-to-chair`, `events.submit-attendance` · any-member, checked against `canSeeEvent`/`mayJoinEvent`. Landing (#108): `events.cancel`, `events.delete` · in run, with reads `describeEventCancel`, `describeEventDelete`.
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
```

### Tables

**`dues_terms`**: a term's dues: `due_on`, and `set_at` (the date a member's history shows the charge). Primary key `term_id`.

**`dues_amounts`**: what each member of an account type owes for a term's dues. Primary key (`term_id`, `account_type_id`), `cents` > 0. A type with no row pays no dues that term.

**`member_dues`**: a **Dues change**: one member's own dues for a term, with a `note` only money officers see. Primary key (`member_id`, `term_id`), `cents` ≥ 0, `changed_by_member_id`, `changed_at`. Putting them back deletes it; the audit log keeps each change.

**`fees`**: a one-off fee. Id is the form's key; `term_id` (the term it was added in), `name`, `due_on` (null: due at once). Delete: hard, when its last member is removed.

**`member_fees`**: a member who owes a fee, and how much. Primary key (`fee_id`, `member_id`), `cents` > 0.

**`dues_payments`**: a payment the Treasurer recorded, made outside HQ. Id is the form's key; `member_id`, `cents` > 0, `paid_on`, `note` (the member sees it), `recorded_by_member_id`. It pays the oldest charge first. Delete: hard (`dues.remove-payment`).

### Actions

- **dues** (`dues.ts`, feature `dues`, permission manage-dues-and-fees): `dues.set`, `dues.record-payment`, `dues.edit-payment`, `dues.remove-payment`, `dues.add-fee`, `dues.edit-fee`, `dues.remove-fee`, `dues.change`, `dues.put-back`. Landing: `dues.set-late-fees` (#127).
- Landing (#128, `ledger.ts`, feature `ledger`, permission manage-the-ledger): `ledger.add-entry`, `ledger.edit-entry`, `ledger.delete-entry`, `ledger.download`.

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
- Landing (#138, `shared-files.ts`, feature `shared-files`, permission manage-shared-files): `shared-files.add`; reads `checkSharedLink`, `turnOnLinkSharing`. Landing (#191): the Stored files page, over `stored_files` with no new table.

## 7. Notifications and email

```mermaid
erDiagram
    members ||--o{ notifications : receives
    members ||--o{ notification_choices : ""
    members ||--o| notification_seen : ""
```

### Tables

**`notifications`**: one row per notification per member, made by `sendNotification`. Key: `key` (unique: sending twice makes one), `member_id`, `category` (events, attendance, tasks, money, announcements, blog, members, system), `kind`, `icon`, `parts` (the sentence), `href`, `actions` and `action_done` (must be one of `actions`), announcement styling (`priority`, `banner_tone`, `popup`, `exec_board`), `read_at`. Delete: the daily sweep deletes rows older than 12 months.

**`notification_choices`**: a member's push and email choices, only the ones they changed. Primary key (`member_id`, `kind`, `channel`), `channel` push or email.

**`notification_seen`**: when a member last looked at the notifications page; the bell counts what came after.

**`email_sends`**: one row per job and recipient, written before Gmail is called and marked `sent_at` after, so a retry sends only to who wasn't reached; `held_until` when Gmail's daily limit refused it. Unique (`job_key`, `address`); also counts today's emails.

**`mailbox_reads`**: where HQ last read a Google account's mailbox for bounces.

### Actions

- **notifications** (`notifications.ts`, feature `notifications`): `notifications.read`, `notifications.act`, `notifications.open` · any-member (their own).
- **settings** (`notification-settings.ts`): `notification-settings.choose` · any-member.
- **bugs** (`bugs.ts`, feature `bug-reports`): `bugs.report` · any-member.
- Landing (#136, `announcements.ts`, feature `announcements`, permission post-announcements): `announcements.post`, `announcements.update`, `announcements.post-now`, `announcements.delete`.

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
- **reports** (`reports.ts`, feature `reports`): read `viewMemberDetails` · view-reports; `reports.download-member-details` · download-csvs.
- **system admin**: `system.alert-settings`, `system.advisor-email`.

## Landing: tables in open pull requests

Read from each pull request's diff on 2026-12-17. #395 is stacked on #396, which is stacked on #400, so #395's diff holds all three.

| PR | Ticket | Adds | Area |
|---|---|---|---|
| #400 | #128 Ledger | `ledger_entries`: `direction` ('in' \| 'out'), `cents` > 0, `entered_on`, `category` (free text; HQ starts with a list in `server/ledger.ts`), `note`, `recorded_by_member_id`, `recorded_at`; index on `entered_on`. Hard delete. | Money |
| #396 | #136 Announcements | `announcements`: `posted_by`, `text`, `image_file_id` (stored file, kind announcement-image) and `image_description`, `audience` (jsonb tagged union, `lib/announcements.ts`), `priority` (standard, important), `card_links`, `post_at` (scheduled), `posted_at` (null while waiting), `edited_at`. Hard delete. | Notifications |
| #395 | #127 Late fees | `late_fee_settings` (one row: `enabled`, `cents`, `grace_days` 0 to 365, `first_due_on` so fees never apply back in time); `late_fees` (primary key `member_id`, `term_id`: at most one per member and term's dues; `cents`, `due_on`, `unpaid_by`, `added_at`). `loadAccounts` counts late fees as charges. | Money |
| #402 | #108 Cancel and delete | `events.cancelled_at`, `cancelled_by_member_id`, `cancel_message`. A cancelled event never counts toward progress. | Events |
| #404 | #119 Events page views | `member_calendar_views` (primary key `member_id`, `screen` phone \| large; `view` list, day, week, month); `hidden_chapter_calendars` (primary key `member_id`, `calendar_id`, cascade both). | Calendar |
| #407 | #138 Shared files | `shared_files`: `key` (unique: a Drive file's id, else the address without its fragment), `url`, `name` (HQ's), `title` (as read), `kind`, `site`, `drive_file_id`, `resource_key`, `file_created_at`, `file_modified_at`, `added_by_member_id` (not null, no `on delete`), `added_at`. | Files |
| #391 | #91 Tasks | Merged 2026-12-17 as this was written: `tasks`, `task_audiences`, `task_completions` and `members.progress_sort`, described above. | Requirements |
| #399 | #191 Stored files | No table: a page over `stored_files`. | Files |

## What each open ticket adds

Every open ticket in milestones 2, 3 and 4 as of 2026-12-17, with the tables, columns and actions it will add or change. Names are proposals that fit the model above; the ticket's engineer may adjust a name and updates this doc when they do. "No change" means the ticket reads existing tables only. Feature names are the ones the tickets give.

### Milestone 2: requirements, events and calendar

| Ticket | Tables and columns | Actions | Uses |
|---|---|---|---|
| #97 Closing and reopening | New `event_attendance_decisions`: primary key (`event_id`, `member_id`), `decision` ('approved' \| 'rejected' \| 'excused'), `amounts` jsonb (null: the event's amounts; else an amount per `event_credits` row, for "changes one person's credit"), `drove` boolean, `decided_by_member_id`, `decided_at`. `events.closed_by_member_id`. `credits.event_id`, `credits.source`. Closing locks the event row (`for update`) and checks `closed_at` is null, so two closers give credit once. | `events.close`, `events.reopen` (permission any-member; in run: organiser, chairs, close-events, one `canCloseEvent` shared with check-in's `canRunCheckIn`); read `closingList`. | D |
| #101 Events waiting to be closed | No table. Partial index `events (ends_at) where closed_at is null and cancelled_at is null`. | read `listEventsToClose` (close-events or in run). | |
| #98 Percentage targets, "so far" | Chapter setting key `progressSoFar` (boolean). Percentage progress counts events whose main requirement is the requirement, the member could sign up for (the shared audience resolver), not cancelled, minus events where they were excused. | `chapter-settings.change` gains the key. | A, D, H |
| #108 Cancelling and deleting an event | Landing in #402 (above). Cancelling also queues the Google update (`queueEventSync`) and one notification job (#133). | `events.cancel`, `events.delete` | I |
| #107 Photo check-in, online code | `event_check_ins.method` adds 'photo'; new `event_check_ins.photo_file_id` → `stored_files` (kind check-in-photo). Closing (#97) deletes the event's check-in photos through `stored_files` with reason "event closed". An online event is one whose locations are all call links (`lib/locations.ts` `linkKind`), not a new column. | `check-in.photo`, `check-in.typed` · any-member. | |
| #118 Find a time | No change: reads `member_busy_times` through the shared audience resolver for who can sign up. | | A |
| #119 The Events page views | Landing in #404 (above). | `calendar.save-view`, `calendar.set-hidden`, `calendar.set-color` | G |
| #120 Sharing calendars and events | No table: Google holds who a calendar is shared with; an event's public link comes from `google_event_copies`. Outbox kind for sharing. | `calendars.share` · share-calendars (feature `calendar-sharing`); read `eventPublicLink` · in run. | I |
| #121 Guests | New `event_guests`: `id`, `event_id` (cascade), `name`, `email` (null for name only), `answer` ('needs-action' \| 'yes' \| 'no' \| 'maybe'), `answer_read_at`, `added_by_member_id`, `added_at`; unique (`event_id`, lower(`email`)) where email is set. Spots taken = sign-ups not cancelled + guests whose answer isn't 'no'. Never earn credit. | `events.add-guest`, `events.remove-guest`, `events.set-guest-answer` · in run (organiser, chairs; feature `guests`), each queueing a Google attendee change. | I |
| #122 Guests' answers from Google | `event_guests.answer` and `answer_read_at` (from #121); `events.guest_answers_read_at`. Reads queued as outbox work: on open, in the slot before lock, before closing, and by the daily sweep for the next two weeks. | outbox kind `guest-answers`; no member action. | I |
| #123 Clash marks and suggestions | No table: reads the member's Google events live and `credits` progress. | reads only. | |
| #165 Google's second review | No change (prepares the review and wording). | | |
| #383 Test calendar sync on series | No change (tests). | | |
| #398 Cancelled marks, Attended / Didn't attend | No table: reads `events.cancelled_at` and `event_attendance_decisions`. | | D |

### Milestone 3: money, notifications and reports

| Ticket | Tables and columns | Actions | Uses |
|---|---|---|---|
| #92 Transitions | New `position_transitions`: `id`, `position_id`, `from_term_id`, `to_term_id`, `task_id` (→ `tasks`, `how = 'transition'`), `completed_at`, `completed_by_member_id`; unique (`position_id`, `to_term_id`). The task's audience is the outgoing and incoming holders (member targets). The permission check reads `completed_at`: from then the outgoing holders lose the position and the incoming holders have it; with none, the term's dates decide as now. Ticks are `task_completions`. | `transitions.complete` · in run (one outgoing and one incoming holder ticked, or an admin or the executive board); created inside `groups.add-holders` for next term (feature `transitions`). | A, E |
| #100 Officers' task table | No table: reads `task_completions`, form submissions (#147) and dates. | `tasks.download` · download-csvs. | E, J |
| #102 Tasks HQ adds on its own | No table: "Submit attendance for…" and "Close…" are worked out when the task list is read (checked in, ended, no attendance, not closed; or waiting to close and you can close it). | none. | D, E |
| #126 The dues task ticks itself off | `tasks.how` adds 'dues' (one per term, for the account types that owe dues). A helper in `server/tasks.ts` writes or deletes the member's `task_completions` row from `loadAccounts`, called inside `dues.record-payment`, `.edit-payment`, `.remove-payment`, `.change` and `.put-back`, and skipped once the task has closed. | none new. | C, E |
| #127 Late fees | Landing in #395 (above). | `dues.set-late-fees`; the daily slot adds fees. | C, H |
| #128 Ledger | Landing in #400 (above). | `ledger.*` | C, J |
| #129 Budgets | New `budgets`: `id`, `term_id`, `group_id` or `position_id` (`num_nonnulls = 1`), `name`, `cents` > 0, `created_by_member_id`, `created_at`. New `budget_audiences` (one target per row, as `task_audiences`, plus the executive board as its group). `ledger_entries.budget_id` (→ `budgets`, `on delete restrict`); spent = its 'out' entries. The Treasurer, the President and manage-the-ledger always see every budget. | `budgets.create`, `budgets.update`, `budgets.delete`, `budgets.set-audience` · manage-the-ledger (and the President in run); spending is `ledger.add-entry` with a `budgetId`. | A, C |
| #133 Notifications about events | No table: kinds in `server/notifications/kinds.ts`; one outbox job per event change. | none new. | I |
| #134 Notifications about tasks and money | No table: kinds; a dues reminder slot per term. | none new. | C, I |
| #135 Reminders and "you're behind" | No table: scheduled jobs keyed by event, task and member so a retry sends once; the daily sweep for falling behind. | none new. | I |
| #136 Announcements with images | Landing in #396 (above). | `announcements.*` | A, I |
| #137 Home page from blocks | `member_preferences` row `home-blocks` (order and hidden). The progress sort stays `members.progress_sort`. | `preferences.save` · any-member (feature `home-page`). | B, G |
| #138 Add a shared file from Drive | Landing in #407 (above). | `shared-files.add` | F |
| #139 Shared file list | `shared_files.name` edited; remove is a hard delete of the row (Drive unchanged). A PDF's first-page picture is a stored file: `STORED_FILE_KINDS` adds 'file-thumbnail', and `shared_files.thumbnail_file_id` points at it. List or large icons is `member_preferences` row `shared-files-view`. | `shared-files.rename`, `shared-files.remove` · manage-shared-files; `preferences.save`. | F, G |
| #140 Home blocks for tasks, dues, files | No table. | none. | C, E, G |
| #141 Member filters | Saved filters move out of `officer_table_views.filters` into `saved_filters`: `id`, `member_id` (owner), `name`, `filter` jsonb, `created_at`; unique (`member_id`, lower(`name`)). #142 needs to load one by id. | `members.save-filter`, `members.delete-filter` · any-member, own filters (feature `member-filters`). | A |
| #142 Email to a chosen group | New `group_emails`: `id` (the form's key), `sent_by_member_id`, `subject`, `body`, `audience` (in a `group_email_audiences` child, or a saved filter id), `sent_at`. One outbox job; recipients in `email_sends`. | `group-email.send` · email-a-group (feature `group-email`). | A, I |
| #143 Drive API-key check | No change (a script and results). | | F |
| #144 Daily shared-file check | `shared_files.unavailable_at` and `checked_at`; the same pair on minutes (#145). | none: the daily sweep. | F, I |
| #145 Meeting minutes | New `event_minutes`: primary key `event_id` (cascade), `drive_file_id`, `resource_key`, `url`, `name`, `file_modified_at`, `linked_by_member_id`, `linked_at`, `unavailable_at`, `checked_at`. Not a `shared_files` row: only people who can see the meeting see it. | `events.link-minutes`, `events.unlink-minutes` · in run (organiser, chairs, manage-shared-files; feature `minutes`). | A, F, I |
| #152 Attendance report | No table: reads `event_attendance_decisions`. | read `attendanceReport` · view-reports; `reports.download-attendance` · download-csvs. | D, J |
| #153 Progress and who-owes reports | No table. | reads · view-reports; `reports.download-progress`, `reports.download-who-owes` · download-csvs. | C, J |
| #154 Report builder | New `saved_reports`: `id`, `member_id` (owner), `name`, `subject` (members, credit, events, attendance, money), `columns` jsonb, `filters` jsonb, `created_at`. Columns come from a server-side list that knows each column's permission. | `reports.save`, `reports.delete`, `reports.download` · view-reports (feature `report-builder`). | J |
| #155 Charts in reports | `saved_reports.chart` ('table' \| 'bar' \| 'line'). | `reports.save` | |
| #185 Weekly email | No table: notification kind `weekly-events` (email only); a Sunday `scheduled_job`; the unsubscribe link is a signed token that writes `notification_choices`. | `notification-settings.unsubscribe` (from the link). | A, I |
| #193 Banners and pop-ups | `announcements` gains `banner_text`, `banner_tone` (urgent, warning, notice), `banner_from`, `banner_until`, `popup_title`, `popup_text`, `popup_from`, `popup_until` (each group all or none). New `announcement_dismissals`: primary key (`announcement_id`, `member_id`), `banner_closed_at`, `popup_seen_at`. No job: windows are checked when a page loads. | `announcements.close-banner`, `announcements.mark-popups-seen` · any-member. | A |

### Milestone 4: the rest, and ready to launch

| Ticket | Tables and columns | Actions | Uses |
|---|---|---|---|
| #55 Help page | No change (static). | | |
| #65 Launch check | No change. | | |
| #82 Full test import | No change: uses `invitations.import`. | | |
| #103 Leaderboards | No table: reads `credits` and the PNM class from `member_account_types`/`members.imported_pnm_class`. | read `leaderboard` · any-member (feature `leaderboards`). | |
| #110 Waiting list | New `event_waitlist`: primary key (`event_id`, `member_id`), `joined_at` (order), `ask_first`, `offered_at`, `hold_until`. Chapter setting keys `waitlistHoldHours`, `wakingHoursStart`, `wakingHoursEnd`, `waitlistCutoffHours`. The hold's end is a `scheduled_job`. | `events.join-waitlist`, `events.leave-waitlist`, `events.accept-spot`, `events.decline-spot` · any-member (feature `waiting-list`); a spot opening runs inside `events.cancel-sign-up`. | H, I |
| #111 Linked events | New `event_links`: `id`, `created_by_member_id`, `created_at`; `events.link_id` (→ `event_links`, set null). Each part's `event_credits` is its share. Credit is given when the last part closes, as `credits` rows with `source = 'linked'`, under a lock on the `event_links` row; reopening any part deletes exactly those. | `events.link`, `events.unlink` · in run (feature `linked-events`). | D |
| #112 Carpools | New `event_drivers`: primary key (`event_id`, `member_id`), `seats` > 0. New `event_riders`: primary key (`event_id`, `member_id`), `driver_member_id`. Taking a seat locks the driver's row and counts riders. A driver cancelling sets their riders' driver to null and notifies them. Closing (#97) starts `drove` from `event_drivers`. | `carpools.offer`, `carpools.withdraw`, `carpools.take-seat`, `carpools.leave-seat` · any-member, signed up (feature `carpools`). | D |
| #131 Chapter store | New `store_items`: `id`, `name`, `description`, `photo_file_id` (stored file, kind store-photo), `created_at`, `deleted_at` (soft: past orders keep it). New `store_item_sizes`: `id`, `item_id`, `name`, `cents` > 0, `position`. New `store_orders`: `id` (the form's key), `member_id`, `size_id`, `cents` (price when ordered), `ordered_at`, `paid_at`, `paid_recorded_by_member_id`, `picked_up_at`, `cancelled_at`. Not in the member balance or the ledger. | `store.add-item`, `store.edit-item`, `store.remove-item`, `store.mark-paid`, `store.mark-picked-up` · a new permission "Manage the store" (Treasurer by default); `store.order`, `store.cancel-order` · any-member (feature `store`). | C |
| #146 Push notifications | New `push_subscriptions`: `id`, `member_id` (cascade), `endpoint` (unique), `p256dh`, `auth`, `created_at`. An expired endpoint is deleted when a send fails with 404 or 410. | `push.subscribe`, `push.unsubscribe` · any-member (feature `push-notifications`). | I |
| #147 Form builder | `tasks.how` adds 'form'. New `task_questions`: `id`, `task_id`, `section_id` (#148), `position`, `kind` (short, paragraph, choice, checkboxes, dropdown, date, file), `label`, `required`, `options` jsonb. New `task_submissions`: primary key (`task_id`, `member_id`), `answers` jsonb, `state` ('submitted' \| 'approved' \| 'sent-back'), `submitted_at`, `decided_by_member_id`, `decided_at`, `note`. Approving writes `task_completions`. | `tasks.save-form` · create-tasks; `tasks.submit-form` · any-member (feature `form-builder`). | E |
| #148 Form sections and branching | New `task_form_sections`: `id`, `task_id`, `position`, `title`, `next_section_id`. `task_questions.options` holds each choice's "go to section". Saving refuses a branch to an earlier section. | `tasks.save-form` | |
| #149 Reviewing submissions | No table beyond #147. | `tasks.approve-submission`, `tasks.send-back-submission` · approve-form-answers (see conflict 5); `tasks.download-submissions` · download-csvs. | E, J |
| #150 File questions and deletion | `tasks.delete_uploads` ('after-approval' \| 'when-task-closes', default after-approval). Uploads are `stored_files` (kind task-upload, `belongs_to_type = 'task-submission'`); their name stays in `task_submissions.answers` after the object is deleted. | none new; approval and the daily sweep delete. | |
| #190 Upload to the chapter's Drive | `google_connections.account` adds 'files' (the check constraint changes); a chapter setting key for the upload folder id. Uploaded files are `shared_files` rows. | `shared-files.start-upload`, `shared-files.finish-upload`, `shared-files.cancel-upload`, `shared-files.new-version` · manage-shared-files; `system.upload-settings` gains the folder. | F, H |
| #191 Stored files page | Landing in #399: no table. | system actions to delete stored files. | |

## Conflicts and open questions for the tech lead

Each is a place where two tickets, or a ticket and the code, imply different models. None is a client question; each needs one engineering call recorded on the tickets it affects.

1. **Does an account type reach the types that build on it?** Permissions (`server/permissions/check.ts`) and tasks (`server/tasks.ts`) say yes; event audiences (`server/events.ts`, `lib/audience.ts`), free time (`server/free-time.ts`) and announcements (#396) say no. The same "Actives" choice reaches different people in a task and in an event. Settle it once in `server/audience.ts` before #98, #129, #136 and #193 build on either answer.
2. **Five audience resolvers, three storage shapes.** See [Audiences](#a-audiences-who-something-is-for). #396 adds a third shape (a tagged union with members) while #391 used rows. Proposed: new audiences are row tables; one resolver; #129 and #142 are the first to use it. #136/#193 could keep their jsonb but resolve through it.
3. **Who drove (#97 vs #112).** #97, due in milestone 2, gives driving credit and shows "Drove · +1h", but carpools (#112) that would say who drove are in milestone 4. Proposed: #97 records `drove` on the closing decision, ticked by the closer; #112 only pre-fills it. Neither keeps a second "drove" record.
4. **Who can close an event.** #106 added `canRunCheckIn` (organiser, chairs, close-events); #97, #101, #102 and #133 each need "can close this event". Proposed: one `canCloseEvent` in `server/events.ts`, which check-in uses too.
5. **"The exec member responsible for a task" (#147, #149, glossary "Task") isn't modelled.** `tasks` has only `created_by_member_id`; the permission list has `approve-form-answers`; #100 says "an officer with permission over a task". Decide whether the approver is anyone with approve-form-answers, the task's creator, or a named member or position on the task (a new `tasks.approver_position_id`).
6. **Guests and the glossary.** The glossary says a guest is added "by email or through a shared link"; #121 drops sign-up by link ("a guest form or 'ask to join' dropped") and adds name-only guests. The glossary needs updating with #121.
7. **Calendars' "Who can see it" and Subscribed calendars have no table and no open ticket.** The glossary describes both (added 2026-12-09), `calendars` has no audience, and nothing in milestones 2 to 4 builds either. Either a ticket is missing or the glossary is ahead of the plan.
8. **Saved filters (#141) vs announcements' picker (#136).** #136's audience picker offers saved filters, but saved filters live in one officer's `officer_table_views` jsonb and #141 hasn't moved them. Proposed: `saved_filters` table in #141; pickers expand a filter to members when chosen; group email (#142) reads it at send time.
9. **`late_fee_settings` is a single-row table** (#395) where other chapter settings are `chapter_settings` keys. Not wrong (typed columns and checks), but the next settings ticket should pick one pattern; proposed: keys in `chapter_settings` for simple values, a table only when the setting has several related values that must change together.
10. **Minutes (#145) vs shared files (#138).** #145 says minutes are accepted "by the same rules as shared files" and #144's check covers them, but they must not appear in the shared file list. Proposed: their own `event_minutes` table, sharing the link check (shared piece F), so #144 checks both.
11. **Action area names drift.** `calendar.*` (#404) beside `calendars.*`; `account.*` beside `accounts.*`. Proposed: plural area names for new actions; existing ones stay, since the audit log stores them.
12. **Dues task (#126) needs a dues task to exist.** Nothing creates "each member's dues task" today: #91 builds officer-made tick tasks, #124 sets dues. Decide whether `dues.set` creates the term's dues task (proposed) or an officer makes it with `how = 'dues'`.
13. **Per-member preference tables keep multiplying** (`officer_table_views`, `member_calendar_views`, `hidden_chapter_calendars`, `members.progress_sort`, and #137, #139 next). Proposed: `member_preferences` (shared piece G) from #137 on.
