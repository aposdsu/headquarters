# HQ's data model: Data and API: #122 Guests' answers from Google (switch `guests`)

Part of [HQ's data model](../../../data-model.md).

#### #122 Guests' answers from Google (switch `guests`)

- **Tables read:** `events`, `event_guests`, `google_event_copies`.
- **Tables added:** `events.guest_answers_read_at` timestamptz.
- **Server functions:** `events.refresh-guest-answers({ eventId })` · `canSeeEvent` → reads the Google event's attendees with a timeout, before its transaction opens, and updates `event_guests.answer` and `answer_read_at`; an answer changed in HQ stands until Google has it; a new No passes the spot to the waiting list; audit only when an answer changed (else returns `null`). The event page calls it after it renders when the last read is over 10 minutes old.
- **Jobs:** `scheduled_job` `guest-answers:<eventId>:lock` in the last slot strictly before `sign_ups_lock_at`, so a freed spot can still be filled (made or moved by `events.create`/`events.update`, and made by `events.approve-suggestion`, while the switch isn't off); the closing list read calls the refresh first, until the event is closed; the daily sweep refreshes events in the next 14 days.
- **Queries:** the list shows the last answers and `answer_read_at` when Google is down.
- **Routes:** none new.
