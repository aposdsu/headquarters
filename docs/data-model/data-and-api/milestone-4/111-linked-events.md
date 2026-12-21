# HQ's data model: Data and API: #111 Linked events (switch `linked-events`)

Part of [HQ's data model](../../../data-model.md).

#### #111 Linked events (switch `linked-events`)

- **Tables read:** `events`, `event_credits`, `event_attendance_decisions`.
- **Tables added:** `event_links`: `id`; `name` text; `created_by_member_id` → members set null; `created_at`. `events.link_id` → event_links set null; index on `link_id`.
- **Server functions:**
  - `events.link({ eventIds, name, linkId? })` makes a set or adds parts to one; `events.unlink({ eventId })` takes a part out · in run `canEditEvent` on every part.
  - `recomputeLinkedCredit(tx, linkId)` in `server/closing.ts`, under a lock on the `event_links` row: deletes the set's `source = 'linked'` rows; then, when every part that isn't cancelled is closed and approved (`close_approved_at` set), gives each member who attended every such part (decision approved, or excused, which counts as attended) one `credits` row per `event_credits` row of each part they were approved for, `source = 'linked'`. Members missing a part get none from any part, and parts' own credit isn't given separately. `events.link`, `events.unlink`, and `events.close`, `events.approve-close`, `events.reopen`, `events.cancel` and `events.delete` on a part all call it, so cancelling or deleting a part shrinks the set and adding one grows it.
- **Queries:** the event page lists the other parts and the member's standing.
- **Routes:** a "Linked events" section on `/events/[id]/edit`.
