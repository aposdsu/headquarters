# HQ's data model: Data and API: #122 Guests' answers from Google (switch `guests`)

Part of [HQ's data model](../../../data-model.md).

#### #122 Guests' answers from Google (switch `guests`)

- **Tables read:** `events`, `event_guests`, `google_event_copies`.
- **Tables added:** `events.guest_answers_read_at` timestamptz.
- **Server functions:** `events.refresh-guest-answers({ eventId })` · in run `canSeeEvent` → reads the Google event's attendees with a timeout and updates `event_guests.answer` and `answer_read_at`; audit only when an answer changed (else returns `null`). The event page calls it after it renders when the last read is over 10 minutes old.
- **Jobs:** `scheduled_job` `guest-answers:<eventId>:lock` in the slot before `sign_ups_lock_at` (made or moved by `events.create`/`events.update`); the closing list read calls the refresh first; the daily sweep refreshes events in the next 14 days.
- **Queries:** the list shows the last answers and `answer_read_at` when Google is down.
- **Routes:** none new.
