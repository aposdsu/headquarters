# HQ's data model: Data and API: #137 Home page built from blocks (switch `home-page`)

Part of [HQ's data model](../../../data-model.md).

#### #137 Home page built from blocks (switch `home-page`)

- **Tables read:** `members` and each block's own tables.
- **Tables added:** `member_preferences` (shared piece G): primary key (`member_id` → members cascade, `name` text); `value` jsonb not null; `updated_at`.
- **Server functions:** `preferences.save({ name, value })` · any-member → upserts after validating `value` with the schema registered for `name` in `server/preferences.ts` (`home-blocks`: order and hidden block ids, at least one shown). The progress sort keeps `members.progress_sort` through `members.set-progress-sort({ sort })` · any-member (exists with #91, or add it here).
- **Queries:** `homeBlocks(db, access)`: the member's order, leaving out blocks whose feature is off (`isOn`); each block's own read (`memberProgress`, announcements, upcoming sign-ups, events they can sign up for).
- **Routes:** `/` (home), "Customize home" sheet.
