# HQ's data model: Landing: tables in open pull requests

Part of [HQ's data model](../data-model.md).

## Landing: tables in open pull requests

Read from each pull request's diff on 2026-12-17. #400 (ledger), #396 (announcements), #391 (tasks) and #399 (stored files page) merged that day and are described in their areas above. #406, #410, #411 and #414 change no table.

| PR | Ticket | Adds | Area |
|---|---|---|---|
| #395 | #127 Late fees | `late_fee_settings` (one row: `enabled`, `cents`, `grace_days` 0 to 365, `first_due_on` so fees never apply back in time); `late_fees` (primary key `member_id`, `term_id`: at most one per member and term's dues; `cents`, `due_on`, `unpaid_by`, `added_at`). `loadAccounts` counts late fees as charges. | Money |
| #402 | #108 Cancel and delete | `events.cancelled_at`, `cancelled_by_member_id`, `cancel_message`. A cancelled event never counts toward progress. | Events |
| #404 | #119 Events page views | `member_calendar_views` (primary key `member_id`, `screen` phone \| large; `view` list, day, week, month); `hidden_chapter_calendars` (primary key `member_id`, `calendar_id`, cascade both). | Calendar |
| #407 | #138 Shared files | `shared_files`: `key` (unique: a Drive file's id, else the address without its fragment), `url`, `name` (HQ's), `title` (as read), `kind`, `site`, `drive_file_id`, `resource_key`, `file_created_at`, `file_modified_at`, `added_by_member_id` (not null, no `on delete`), `added_at`. | Files |
