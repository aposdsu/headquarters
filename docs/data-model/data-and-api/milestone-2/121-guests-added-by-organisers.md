# HQ's data model: Data and API: #121 Guests added by organisers (switch `guests`)

Part of [HQ's data model](../../../data-model.md).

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
