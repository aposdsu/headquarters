# HQ's data model: Data and API: #145 Meeting minutes as a linked Google Doc (switch `minutes`)

Part of [HQ's data model](../../../data-model.md).

#### #145 Meeting minutes as a linked Google Doc (switch `minutes`)

- **Tables read:** `events`, `event_chairs`, `google_connections`.
- **Tables added:** `event_minutes`: primary key `event_id` → events cascade; `drive_file_id` text not null; `resource_key` text; `url` text not null; `name` text not null; `file_modified_at` timestamptz; `linked_by_member_id` → members set null; `linked_at`; `unavailable_at`, `checked_at` timestamptz.
- **Server functions** (`events.ts`), in run: organiser, chairs or manage-shared-files:
  - `events.link-minutes({ eventId, url, pickedAccount? })` → runs the link check (a Google Doc, owned by the chapter's Workspace domain or in its shared drive, anyone with the link can open it), upserts, notifies everyone who can see the event (kind minutes-posted).
  - `events.unlink-minutes({ eventId })` → deletes; nobody notified.
- **Jobs:** the daily check (#144) reads the Doc's modified time; newer notifies (kind minutes-updated).
- **Queries:** `getEventMinutes(db, access, eventId)`, only when `canSeeEvent`.
- **Routes:** the Minutes box and "Link minutes" on `/events/[id]`.
