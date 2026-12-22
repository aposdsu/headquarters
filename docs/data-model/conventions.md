# HQ's data model: Conventions every table follows

Part of [HQ's data model](../data-model.md).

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
- **Migrations.** `pnpm db:generate` after editing `schema.ts`; expand, then contract, because the deployed code must keep working against the new schema. Hand-written SQL (the terms exclusion constraint) goes at the end of the generated file. Each file is named after the moment it was made, so migrations from parallel pull requests land in any order. When one has to be generated again, copy its hand-written SQL into the new file.
- **Stored per member, not per device.** A member's choices (views, sort orders, hidden calendars) are rows keyed by `member_id`, so they follow them to every device. See [Member preferences](shared-pieces.md#g-member-preferences).
