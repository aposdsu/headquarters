# HQ's data model: Data and API: #579 Suggested events (switch `events`)

Part of [HQ's data model](../../../data-model.md).

#### #579 Suggested events (switch `events`)

- **Tables read:** `events`, `calendar_editors`, `grants`, `role_permissions`.
- **Tables added:** on `events`: `suggested_by_member_id` → members set null; `suggestion_state` text null, check in ('waiting', 'declined') (null is a normal event, including an approved suggestion); `suggestion_decided_by_member_id` → members set null; `suggestion_decided_at` timestamptz. Events with a `suggestion_state` are left out of every calendar, sign-up and progress query.
- **Server functions:** `events.create` with the suggest-events permission and no edit access saves `suggestion_state = 'waiting'`; `events.approve-suggestion({ eventId })` and `events.decline-suggestion({ eventId })` · edit access to the event's calendar, each sends the `suggestion-answered` notification.
- **Queries:** the Closing queue's "Waiting for approval" box; the suggester's own suggested events.
- **Routes:** none new: `/events/new`, `/events/[id]/edit`, `/events`, `/events/[id]` and `/closing-queue`.
