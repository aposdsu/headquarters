# HQ's data model: Data and API: milestone 2

Part of [HQ's data model](../data-model.md).

### Data and API: milestone 2

#### #97 Closing and reopening an event (switch `events`)

- **Tables read:** `events`, `event_credits`, `event_chairs`, `event_sign_ups`, `event_check_ins`, `event_attendance`, `credits`.
- **Tables added:**
  - `event_attendance_decisions`: primary key (`event_id` → events cascade, `member_id` → members cascade); `decision` text check in ('approved', 'rejected', 'excused'); `amounts` jsonb null (null: the event's amounts; otherwise `{ "<kind>:<position>": amount }` per `event_credits` row); `drove` boolean not null default false; `decided_by_member_id` → members set null; `decided_at` timestamptz not null. Index on `member_id`.
  - `events.closed_by_member_id` → members set null.
  - `credits.event_id` → events cascade, null; `credits.source` text not null default 'hand', check in ('hand', 'event', 'linked'); check `(source = 'hand') = (event_id is null)`. Index on `event_id`.
  - `events.close_approved_at` timestamptz null and `events.close_approved_by_member_id` → members set null, for the second approval (Kingsley, 2026-12-17). Checks: approved only once closed (`close_approved_at is null or closed_at is not null`), an approver only with a time, and the approver is never the closer. The schema migration sets `close_approved_at = closed_at` on any event already closed, so none waits for approval.
  - Chapter setting key `closeNeedsApproval` (boolean, default false).
- **Server functions** (`server/actions/closing.ts`):
  - `events.save-decisions({ eventId, decisions: { memberId, decision, amounts?, drove }[] })` · in run `canCloseEvent` → upserts decisions (the closer's work saved as they go).
  - `events.close({ eventId })` · in run `canCloseEvent` → locks the event row `for update`, refuses if `closed_at` is set, writes one `credits` row per approved member per `event_credits` row (attending for everyone approved; driving where `drove`), `source = 'event'`, and, with `chairCredit` on, one per `event_chair_credits` row at the close itself, whatever the approval setting; sets `closed_at`, `closed_by_member_id`; deletes check-in photos (#107). With `closeNeedsApproval` off it also sets `close_approved_at` to the same time and queues credit and attendance notifications (#133). With it on, the credit waits: no `credits` rows yet, and HQ tells whoever can approve.
  - `events.approve-close({ eventId })` · in run `canApproveClose` → locks the event row `for update`, refuses unless it's closed and not approved, writes the credit rows `events.close` would have, sets `close_approved_at` and `close_approved_by_member_id`, and queues the credit and attendance notifications. Members' hours and credit count from here.
  - `chapter-settings.change` accepts `closeNeedsApproval` · change-chapter-settings. Turning it off approves nothing that's waiting; those events still need their approval.
  - `events.reopen({ eventId })` · in run `canCloseEvent` → deletes `credits` where `event_id` and `source = 'event'`, and linked credit (#111); clears `closed_at`, `closed_by_member_id` and both approval columns. Decisions stay, so closing again starts from them. Reopening is also how a close waiting for approval goes back, with no credit to take away; there's no separate decline.
- **Reads** (`server/closing.ts`): `canCloseEvent` and `canApproveClose` (#423); `getClosingList(db, access, eventId)`: everyone signed up (not cancelled) or checked in, with check-in method and time, submitted attendance, saved decision, the event's amounts and "Chair · +1h" (from `event_chair_credits`) / "Drove · +1h" extras. Guests (#121) show without decisions.
- **Routes:** `/events/[id]/close`, which shows a closed event waiting for approval and its Approve button to whoever `canApproveClose`; `closeNeedsApproval` on `/settings/chapter/events`.

#### #98 Percentage targets and the "so far" view (switch `requirements`)

- **Tables read:** `requirements`, `requirement_terms`, `requirement_targets`, `requirement_overrides`, `events`, `event_attendance_decisions`, `chapter_settings`.
- **Tables added:** chapter setting key `progressSoFar` (boolean, default false).
- **Server functions:** `chapter-settings.change` accepts `progressSoFar` · change-chapter-settings. `requirements.set-targets` accepts 0%: `readAmount` (`lib/targets.ts`) takes 0 to 100 for a percentage, so a type that builds on another can override its parent with 0 and still have the requirement, owing 0 (Kingsley, 2026-12-17: a type overrides values but never drops them).
- **Queries:** in `server/progress.ts`, `percentageProgress(db, memberId, requirementId, termId)`: counted events are this term's events whose main requirement is the requirement, not cancelled, that the member could sign up for (`server/audience.ts`), minus those where their decision is 'excused'; attended are approved decisions. An event is done once its close is approved (`close_approved_at` set, which the close itself does when the chapter needs no second approval), and only then do its approved and excused decisions count; every other counted event is left, including ended ones waiting to be closed or approved, and the "so far" total is the done events. Someone signed up or approved as attending counts as able to sign up. Returns attended, total, left, needed, `behind` (needs more than half of the events left, as the brief says) and `cantMeet`. `memberProgress` uses it for percentage requirements.
- **Routes:** existing `/requirements`, `/requirements/[id]`, home's My progress; `/settings/chapter/general` gets the setting.

#### #101 Events waiting to be closed (switch `events`)

- **Tables read:** `events`, `event_chairs`.
- **Tables added:** partial index `events_waiting_to_close_idx` on `events (ends_at) where closed_at is null and cancelled_at is null`.
- **Server functions:** none.
- **Queries:** `listEventsToClose(db, access)` in `server/closing.ts`: ended, not closed, not cancelled, where `canCloseEvent`, oldest first, with how long each has waited; then closed events waiting for approval (`closed_at` set, `close_approved_at` null) where `canApproveClose`, with who closed them.
- **Routes:** `/closing-queue` (already in the menu).

#### #107 Check-in by photo, and the code at online events (switch `check-in`)

- **Tables read:** `events`, `event_sign_ups`, `chapter_settings` (check-in settings), `stored_files`.
- **Tables added:** `event_check_ins.method` check adds 'photo' and 'typed'; `event_check_ins.photo_file_id` → stored_files, null; check `(method = 'photo') = (photo_file_id is not null)`; `events.offers_typed_code` boolean not null default false (Kingsley, 2026-12-17: the organiser chooses).
- **Server functions** (`check-in.ts`):
  - `check-in.photo({ eventId, fileId })` · any-member, in run: on the list or may join, check-in open, photo allowed in check-in settings, file confirmed with kind check-in-photo → inserts the check-in, puts them on the sign-up list.
  - `check-in.typed({ code })` · any-member, in run: finds the one event offering the typed code whose check-in is open and whose current code, or the one before it for 10 seconds, matches (no match is a wrong code); inserts the check-in, no location check. Codes are unique among events with check-in open. What a QR code holds never checks anyone in here.
  - `events.create` and `events.update` accept `offersTypedCode`. The form starts it on for an online-only event (every location is a call link, `lib/locations.ts`) and off otherwise, and a hybrid event can turn it on.
- **Queries:** `checkInScreen` (existing) shows the typed code when the event offers it.
- **Routes:** existing `/events/[id]/check-in` and `/check-in/[code]`, new `/check-in` (the code to type) and `/check-in/[eventId]/photo`; the photo is uploaded with `files.request-upload`/`files.confirm-upload` first. Closing (#97) deletes the event's check-in photos with reason "event closed".

#### #118 Find a time (switch `calendar-reading`)

Built on the paused branch `feat/118-find-a-time-heat-map`; the slice reuses it.

- **Tables read:** `events` (the form's who-can-sign-up audience), `member_busy_times`, `members`, `member_account_types`, `position_holders`.
- **Tables added:** none.
- **Server functions:** none.
- **Queries:** the heat map in `server/free-time.ts` for the form's audience and week, with `lib/find-a-time.ts` and `lib/heat.ts` working out the shading; a read Server Action in `app/(app)/(shell)/events/actions.ts` refreshes it when the audience changes.
- **Routes:** a "Find a time" tab on `/events/new` and `/events/[id]/edit`.

#### #120 Sharing calendars and events (switch `calendar-sharing`)

- **Tables read:** `calendars`, `google_event_copies`, `events`, `event_chairs`.
- **Tables added:** none: Google holds who a calendar is shared with.
- **Server functions:**
  - `calendars.share({ calendarId, email })` · share-calendars → outbox `calendar-share` (Google ACL insert, reader role). Refuses a calendar without a Google id yet.
  - `calendars.unshare({ calendarId, email })` · share-calendars → outbox `calendar-unshare`.
- **Queries:** `calendarSharing(db, calendarId)`: its public address and subscribe links, and the people it's shared with, read from Google's ACL with a timeout (last known on failure). `eventPublicLink(db, access, eventId)`: the event's Google link from `google_event_copies`, for the organiser and chairs.
- **Routes:** the share dialog on the calendar's settings page (`/settings/chapter/calendars/[id]`, from the Calendars settings ticket) and "Share" on `/events/[id]`.

#### #121 Guests added by organisers (switch `guests`)

- **Tables read:** `events`, `event_chairs`, `event_sign_ups`.
- **Tables added:** `event_guests`: `id` uuid; `event_id` → events cascade; `name` text not null; `email` text null; `answer` text not null default 'needs-action', check in ('needs-action', 'yes', 'no', 'maybe'); `answer_read_at` timestamptz; `added_by_member_id` → members set null; `added_at`. Unique index on (`event_id`, lower(`email`)) where `email` is not null. Index on `event_id`.
- **Server functions** (`server/actions/guests.ts`), each in run `canEditEvent`, and each queues nothing for a guest with no email:
  - `events.add-guest({ eventId, id?, name, email? })` → refuses a full event (spots taken counts guests whose answer isn't 'no', and spots held for the waiting list); inserts; with an email, outbox `google-event-attendees` (Google sends the invitation).
  - `events.remove-guest({ guestId })` → deletes; outbox the same; a guest who wasn't 'no' leaves a spot, which `fillSpot` gives to the next member waiting.
  - `events.set-guest-answer({ guestId, answer })` → updates; outbox the same, with `guestId` in its payload; a change to 'no' leaves a spot, which `fillSpot` gives to the next member waiting.
  - The `google-event-attendees` row writes the event to Google as any event write does. Every write of an event carries its guests with an email as attendees (Google's update replaces the whole event) and asks Google to email them (`sendUpdates=all`). Guests answer in Google, so a write first reads Google's copy and sends back each guest's answer there; HQ's answer goes out only for a guest new to the copy and for the guest in the row's `guestId`, whose answer someone just changed in HQ. Deleting an event asks it too, so guests get Google's cancellation.
- **Queries:** `getEvent` (`server/events.ts`) returns `guests` in the order they were added, and the list shows them first, marked as guests, as DESIGN.md says; `spotsTaken` adds guests not 'no'. Closing never gives guests credit.
- **Routes:** "Add guests" from More actions on `/events/[id]`.

#### #122 Guests' answers from Google (switch `guests`)

- **Tables read:** `events`, `event_guests`, `google_event_copies`.
- **Tables added:** `events.guest_answers_read_at` timestamptz.
- **Server functions:** `events.refresh-guest-answers({ eventId })` · in run `canSeeEvent` → reads the Google event's attendees with a timeout and updates `event_guests.answer` and `answer_read_at`; audit only when an answer changed (else returns `null`). The event page calls it after it renders when the last read is over 10 minutes old.
- **Jobs:** `scheduled_job` `guest-answers:<eventId>:lock` in the slot before `sign_ups_lock_at` (made or moved by `events.create`/`events.update`); the closing list read calls the refresh first; the daily sweep refreshes events in the next 14 days.
- **Queries:** the list shows the last answers and `answer_read_at` when Google is down.
- **Routes:** none new.

#### #123 Clash marks and event suggestions (switch `calendar-reading`)

- **Tables read:** `events`, `event_sign_ups`, `event_credits`, `credits`, `requirement_targets` (through `memberProgress`).
- **Tables added:** none.
- **Server functions:** none.
- **Queries:** in `server/calendar-view.ts`, `loadCalendarView` (from #119) marks each chapter event that overlaps a busy event in the member's shown Google calendars (read live, as the calendar views do; copies of chapter events don't count) and says which one (`clashWith`: the first by start). `lists.fits` (the Fits your free time box, its count and its Show) is every upcoming event from today on that the member may sign up for, that isn't full and doesn't clash, ordered by what the member is behind on: the rows of `memberProgress` for the current term with status behind, most behind first. Events giving credit for attending to the most behind requirement come first, then the next, then the rest, each group by start time, and `fitsFirst` names the requirement it leads with. `clashWith(db, memberId, event, deps?)` in `server/free-time.ts` is the same read for one event, for the event page's flash. Both are empty while `calendar-reading` is off or Google Calendar isn't connected. The ticket said the next 4 weeks; the design says from today on, which is what #119 built and what the counters use, so it stays.
- **Routes:** the marks in `/events` views; suggestions, with the line saying why they're in that order, in the "Fits your free time" box and in List with Show on Fits your free time; the flash on `/events/[id]`; not connected shows the connect invitation.

#### #398 Cancelled marks, and Attended or Didn't attend (switch `month-calendar`)

- **Tables read:** `events`, `event_sign_ups`, `event_attendance_decisions`.
- **Tables added:** none.
- **Server functions:** none.
- **Queries:** the calendar views' event read (from #119) adds `cancelledAt`, and for the member's past sign-ups `attendance`: 'attended' (decision approved), 'excused' (decision excused), 'didnt-attend' (closed without either) or null (not closed, a close still waiting for its second approval included).
- **Routes:** `/events` views.
