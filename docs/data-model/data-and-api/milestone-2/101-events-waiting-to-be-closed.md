# HQ's data model: Data and API: #101 Events waiting to be closed (switch `events`)

Part of [HQ's data model](../../../data-model.md).

#### #101 Events waiting to be closed (switch `events`)

- **Tables read:** `events`, `event_chairs`.
- **Tables added:** partial index `events_waiting_to_close_idx` on `events (ends_at) where closed_at is null and cancelled_at is null`.
- **Server functions:** none.
- **Queries:** `listEventsToClose(db, access)` in `server/closing.ts`: ended, not closed, not cancelled, where `canCloseEvent`, oldest first, with how long each has waited; then closed events waiting for approval (`closed_at` set, `close_approved_at` null) where `canApproveClose`, with who closed them.
- **Routes:** `/closing-queue` (already in the menu).
