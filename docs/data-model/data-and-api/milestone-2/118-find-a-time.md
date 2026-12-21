# HQ's data model: Data and API: #118 Find a time (switch `calendar-reading`)

Part of [HQ's data model](../../../data-model.md).

#### #118 Find a time (switch `calendar-reading`)

Built on the paused branch `feat/118-find-a-time-heat-map`; the slice reuses it.

- **Tables read:** `events` (the form's who-can-sign-up audience), `member_busy_times`, `members`, `member_account_types`, `position_holders`.
- **Tables added:** none.
- **Server functions:** none.
- **Queries:** the heat map in `server/free-time.ts` for the form's audience and week, with `lib/find-a-time.ts` and `lib/heat.ts` working out the shading; a read Server Action in `app/(app)/(shell)/events/actions.ts` refreshes it when the audience changes.
- **Routes:** a "Find a time" tab on `/events/new` and `/events/[id]/edit`.
