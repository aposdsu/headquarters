# HQ's data model: Data and API: #107 Check-in by photo, and the code at online events (switch `check-in`)

Part of [HQ's data model](../../../data-model.md).

#### #107 Check-in by photo, and the code at online events (switch `check-in`)

- **Tables read:** `events`, `event_sign_ups`, `chapter_settings` (check-in settings), `stored_files`.
- **Tables added:** `event_check_ins.method` check adds 'photo' and 'typed'; `event_check_ins.photo_file_id` → stored_files, null; check `(method = 'photo') = (photo_file_id is not null)`; `events.offers_typed_code` boolean not null default false (Kingsley, 2026-12-17: the organiser chooses).
- **Server functions** (`check-in.ts`):
  - `check-in.photo({ eventId, fileId })` · any-member, in run: on the list or may join, check-in open, photo allowed in check-in settings, file confirmed with kind check-in-photo → inserts the check-in, puts them on the sign-up list.
  - `check-in.typed({ code })` · any-member, in run: finds the one event offering the typed code whose check-in is open and whose current code, or the one before it for 10 seconds, matches (no match is a wrong code); inserts the check-in, no location check. Codes are unique among events with check-in open. What a QR code holds never checks anyone in here.
  - `events.create` and `events.update` accept `offersTypedCode`. The form starts it on for an online-only event (every location is a call link, `lib/locations.ts`) and off otherwise, and a hybrid event can turn it on.
- **Queries:** `checkInScreen` (existing) shows the typed code when the event offers it.
- **Routes:** existing `/events/[id]/check-in` and `/check-in/[code]`, new `/check-in` (the code to type) and `/check-in/[eventId]/photo`; the photo is uploaded with `files.request-upload`/`files.confirm-upload` first. Closing (#97) deletes the event's check-in photos with reason "event closed".
