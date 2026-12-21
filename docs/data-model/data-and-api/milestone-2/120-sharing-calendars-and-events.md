# HQ's data model: Data and API: #120 Sharing calendars and events (switch `calendar-sharing`)

Part of [HQ's data model](../../../data-model.md).

#### #120 Sharing calendars and events (switch `calendar-sharing`)

- **Tables read:** `calendars`, `google_event_copies`, `events`, `event_chairs`.
- **Tables added:** none: Google holds who a calendar is shared with.
- **Server functions:**
  - `calendars.share({ calendarId, email })` · share-calendars → outbox `calendar-share` (Google ACL insert, reader role). Refuses a calendar without a Google id yet.
  - `calendars.unshare({ calendarId, email })` · share-calendars → outbox `calendar-unshare`.
- **Queries:** `calendarSharing(db, calendarId)`: its public address and subscribe links, and the people it's shared with, read from Google's ACL with a timeout (last known on failure). `eventPublicLink(db, access, eventId)`: the event's Google link from `google_event_copies`, for the organiser and chairs.
- **Routes:** the share dialog on the calendar's settings page (`/settings/chapter/calendars/[id]`, from the Calendars settings ticket) and "Share" on `/events/[id]`.
