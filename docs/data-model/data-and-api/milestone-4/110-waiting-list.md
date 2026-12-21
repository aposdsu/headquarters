# HQ's data model: Data and API: #110 Waiting list (switch `waiting-list`)

Part of [HQ's data model](../../../data-model.md).

#### #110 Waiting list (switch `waiting-list`)

- **Tables read:** `events`, `event_sign_ups`, `chapter_settings`.
- **Tables added:** `event_waitlist`: primary key (`event_id` → events cascade, `member_id` → members cascade); `joined_at` not null (the order); `ask_first` boolean not null default false; `offered_at`, `hold_until` timestamptz. Index on (`event_id`, `joined_at`). Chapter setting keys `waitlistAskFirst` (false), `waitlistHoldHours` (3), `wakingHoursStart` ('08:00'), `wakingHoursEnd` ('22:00').
- **Server functions** (`server/actions/waitlist.ts`, re-exported from `events.ts`; the rules in `server/waitlist.ts`):
  - `events.join-waitlist({ eventId, askFirst })`, `events.leave-waitlist({ eventId })` · in run `mayJoinEvent`, event full, sign-ups not closed. `askFirst` is kept only while `waitlistAskFirst` is on.
  - `events.accept-spot({ eventId })`, `events.decline-spot({ eventId })` · the member holding the spot (also the notification's buttons, through `server/notifications/effects.ts`). An expired or declined holder leaves the waiting list.
  - `events.add-to-list({ eventId, memberIds })`, `events.remove-from-list({ eventId, memberId })` · anyone with edit access, at any time until the event closes; adding may go past the limit and moves nobody in; someone added leaves the waiting list. Each is told (Sign-up confirmed, or `taken-off-list`).
  - `chapter-settings.waiting-list({ askFirst, holdHours?, waking? })` · change-chapter-settings. `holdHours` is 1 to 48 and may be fractional (1.5); `waking` ends after it starts. The page sends both only while Ask me first is ticked. A change applies to holds that start after it.
  - Every change to an event's spots locks its `events` row first (`select … for update`), so two at once are counted one after the other and never go past the limit. A held spot counts as taken.
  - A spot opening (`events.cancel-sign-up`, an organiser removing someone, the limit raised) runs `fillSpot(tx, eventId)` until sign-ups close (`sign_ups_lock_at`, or the event's start): the next member moves onto the sign-up list at once and is told (Kingsley, 2026-12-17). With `waitlistAskFirst` on, a member who chose ask-me-first instead gets `hold_until` counted in waking hours, never past sign-ups closing, and a `scheduled_job` at that slot (kind spot-opened); inside the last 3 hours before sign-ups close everyone is moved at once. With nobody waiting, the spot is open to anyone allowed to sign up. Guests have no waiting list.
- **Jobs:** `waitlist-hold:<eventId>:<memberId>` at `hold_until`: unanswered, passes the spot to the next.
- **Queries:** the event page shows the member's place and any held spot.
- **Routes:** `/events/[id]`; the setting on `/settings/chapter/events` (admins).
