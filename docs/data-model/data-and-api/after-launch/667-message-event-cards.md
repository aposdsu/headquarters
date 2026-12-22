# HQ's data model: Data and API: #667 Event cards in messages (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #667 Event cards in messages (switch `messages`)

- **HQ tables:** none new. **Read:** the event, its calendar's access, sign-ups and waiting list, for all the events asked for at once. Who may see and join is `canSeeEvent`, `mayJoinEvent`, `signUpWindow` and `isFull` (built). Where the member stands is worked out inside the event page today: this ticket moves it into one function in `server/events.ts` that the page and the card both use. `getEvent` reads one event with all its sign-ups and notes, so the card gets its own smaller read.
- **Route:** `GET /api/messages/events?ids=` (up to 10 → for each one the member may see: title, start, end, place, spots, and where they stand; the rest are left out). Any member with the `messages` and `events` switches.
- **Server function:** `events.sign-up` (built).
- **Worker:** nothing. The message holds only the address, and the browser finds the event in it.
- **Database:** this is the one part of reading messages that asks HQ's database. It does so when a card comes on screen or the member comes back to the tab, with each answer kept in the tab for 5 minutes, and after a try at signing up. **Never** on a timer: one window left open would keep the database awake all day.
- **Files and areas:** `app/api/messages/events/`, `server/events.ts`, `app/(app)/(shell)/events/[id]/page.tsx`, `lib/messages/`, `app/(app)/(shell)/messages/`.
