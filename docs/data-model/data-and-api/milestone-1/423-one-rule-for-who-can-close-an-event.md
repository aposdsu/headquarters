# HQ's data model: Data and API: #423 One rule for who can close an event (no switch)

Part of [HQ's data model](../../../data-model.md).

#### #423 One rule for who can close an event (no switch)

- **Tables read:** `events` (`organiser_member_id`, `closed_by_member_id`), `event_chairs`.
- **Tables added:** none.
- **Server functions:** none.
- **Queries** (`server/closing.ts`): `canCloseEvent(access, event)`: the organiser, a chair, or anyone with close-events; check-in's `canRunCheckIn` calls it. `canApproveClose(access, event)`: the organiser or anyone with close-events, and never the person in `closed_by_member_id`. It's a separate rule, so a chair without close-events can close an event but can't approve it.
- **Routes:** none.
