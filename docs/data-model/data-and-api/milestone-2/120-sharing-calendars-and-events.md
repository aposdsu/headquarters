# HQ's data model: Data and API: #120 Sharing calendars and events (switch `calendar-sharing`)

Part of [HQ's data model](../../../data-model.md).

#### #120 Sharing calendars and events (switch `calendar-sharing`)

- **Tables read:** `calendars`, `google_event_copies`, `events`, `event_chairs`.
- **Tables added:** none: Google holds who a calendar is shared with.
- **Server functions:**
  - `calendars.share({ calendarId, email })` · share-calendars → outbox `calendar-share` (Google ACL insert, reader role). Refuses a calendar without a Google id yet, a subscribed one, and one the member can't see (not found).
  - `calendars.unshare({ calendarId, email })` · share-calendars → outbox `calendar-unshare`.
- **Queries:** `calendarSharing(db, calendarId)`: its public address and subscribe links, and the people it's shared with, read from Google's ACL with a timeout (HQ's own share requests in the outbox on failure). `eventPublicLink(db, access, eventId)`: the event's Google link from `google_event_copies`, for anyone who can edit the event, and null on a private calendar.
  - `describeCalendarSharing({ calendarId })` (`calendars.ts`) · any-member: what the share screen shows. The people only for share-calendars; a private calendar answers not found to anyone else.
- **Routes:** the share dialog on the calendar's settings page (`/settings/chapter/calendars/[id]`, from the Calendars settings ticket) its row in the Events page's Filter panel, and "Share" on `/events/[id]`.
