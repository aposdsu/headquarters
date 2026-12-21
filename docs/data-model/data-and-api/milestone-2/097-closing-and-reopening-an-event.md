# HQ's data model: Data and API: #97 Closing and reopening an event (switch `events`)

Part of [HQ's data model](../../../data-model.md).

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
