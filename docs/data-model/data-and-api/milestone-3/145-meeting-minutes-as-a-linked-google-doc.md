# HQ's data model: Data and API: #145 Meeting minutes as a linked Google Doc (switch `minutes`)

Part of [HQ's data model](../../../data-model.md).

#### #145 Meeting minutes as a linked Google Doc (switch `minutes`)

- **Tables read:** `events`, `event_chairs`, `google_connections`.
- **Tables added:** `event_minutes`: primary key `event_id` → events cascade; `drive_file_id` text not null; `resource_key` text; `url` text not null; `name` text not null; `file_modified_at` timestamptz; `linked_by_member_id` → members set null; `linked_at`; `unavailable_at`, `checked_at` timestamptz.
- **Server functions** (`event-minutes.ts`), in run: organiser, chairs, `canEditEvent` or manage-shared-files, for an event they can see:
  - `events.link-minutes({ eventId, url, accessToken? })` → with no position account needed, runs the link check (a Google Doc, owned by the chapter's Workspace domain or in any shared drive, anyone with the link can open it; `accessToken` is Google's short-lived permission for a Doc chosen with its picker, never kept), upserts, notifies everyone who can see the event (kind minutes-posted).
  - `events.unlink-minutes({ eventId })` → deletes; nobody notified.
  - `events.turn-on-minutes-sharing({ eventId, url, accessToken })` → sets a Doc the member picked to "Anyone with the link can view", then checks it again.
  - Read: `checkMinutesLink({ eventId, url, accessToken? })` → what's wrong with the link, or the Doc's name, how many members hear, and the minutes it replaces.
- **Jobs:** the daily check (#144) reads the Doc's modified time; newer notifies everyone who can see the event (kind minutes-updated). A Doc that no longer opens is marked, and whoever linked it is told (kind file-stopped-opening), or everyone with manage-shared-files who can see the event once the linker is removed or can't link its minutes anymore.
- **Queries:** `getEventMinutes(db, access, eventId)`, only when `canSeeEvent`.
- **Routes:** the Minutes box and "Link minutes" on `/events/[id]`; `/api/event-minutes/check` for the dialog's check.
