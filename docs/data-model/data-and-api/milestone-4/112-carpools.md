# HQ's data model: Data and API: #112 Carpools (switch `carpools`)

Part of [HQ's data model](../../../data-model.md).

#### #112 Carpools (switch `carpools`)

Built on the paused branch `feat/112-carpools`; the schema pull request takes its tables as they are, and the slice reuses the branch without its migration.

- **Tables read:** `events`, `event_sign_ups`, `members`.
- **Tables added:**
  - `event_cars`: primary key (`event_id` → events cascade, `driver_id` → members cascade); `seats` 1 to 20; `leaving_from` text; `leaving_at` smallint (minutes after midnight on the chapter's clock, 0 to 1439); `created_at`.
  - `event_car_riders`: primary key (`event_id` → events cascade, `member_id` → members cascade); `driver_id` null; `dropped_by_id` → members cascade; foreign key (`event_id`, `driver_id`) → `event_cars` cascade; check that exactly one of `driver_id` and `dropped_by_id` is set. A rider whose driver stopped keeps who stopped, and no car, until they take another seat.
- **Server functions** (`carpools.ts`, any-member, signed up and not cancelled, checked in run): `carpools.offer-to-drive({ eventId, seats, leavingFrom?, leavingAt? })`, `carpools.change-seats` (not below riders), `carpools.take-seat({ eventId, driverId })` (locks the car, refuses when full: "That seat was just taken."), `carpools.leave-car`, `carpools.stop-driving` (riders' seats become dropped; they're told with the `driver-stopped` happening under the sign-ups kind). All of them are refused once the event is cancelled or closed. `events.cancel-sign-up` also stops driving or leaves the car.
- **Queries:** `server/carpools.ts`: an event's cars, the member's own standing for the event page's row. Closing (#97) starts `drove` from `event_cars`.
- **Routes:** `/events/[id]/carpools`; the Carpools row on `/events/[id]`.
