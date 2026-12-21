# HQ's data model: Data and API: #141 Filter the member list, save filters (switch `member-filters`)

Part of [HQ's data model](../../../data-model.md).

#### #141 Filter the member list, save filters (switch `member-filters`)

- **Tables read:** `members`, `member_account_types`, `position_holders`, `family_links`, `profile_answers`, `officer_table_views`.
- **Tables added:** `saved_filters` (landed in the schema pull request): `id`; `member_id` → members cascade (the officer who saved it); `name` text not null; `filter` jsonb not null; `created_at`; unique (`member_id`, lower(`name`)). The slice's one migration copies each officer's filters out of `officer_table_views.filters` into rows (an entry with no name or no filter object is left behind; of two names that are the same ignoring case, the first is kept), then drops that column: the contract step.
- **Server functions** (`server/actions/member-filters.ts`, behind `member-filters`): `members.save-filter({ id?, name, filter })`, `members.delete-filter({ filterId })` · any-member, own filters, and manage-the-roster in run. Saving without an `id` under a name the officer already has (ignoring case) replaces that filter and keeps its id; each writes one audit entry that names the filter, not its contents.
- **Queries:** `filterMembers(db, access, filter)` in `server/members/filter-members.ts`: the members the officer table shows for that filter, by applying the table's own `matches` to `loadOfficerTable`'s rows, so a saved filter and the table never disagree and a column the officer may not see can't narrow it (the table already loads every member for the browser, so this isn't a second set of rules in SQL). The Members directory has no saved filters and doesn't use it: it filters the roster it already has in the browser by PNM class, position and family only. `listSavedFilters(db, access)` in `server/members/saved-filters.ts`.
- **Routes:** `/members/manage` (officer table, Filter popover), `/members` (directory filter).
