# HQ's data model: Data and API: #667 Event cards in messages (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #667 Event cards in messages (switch `messages`)

- **HQ tables:** none new. **Read:** the event, its calendar's access, sign-ups and waiting list, through the same function the event page uses, so what a member may see is decided in one place.
- **Route:** `GET /api/messages/events?ids=` (up to 10 → for each one the member may see: title, start, end, place, spots, and where they stand; the rest are left out). Any member with the `messages` switch.
- **Server function:** `events.sign-up` (built).
- **Worker:** nothing. The message holds only the address, and the browser finds the event in it.
- **Database:** this is the one part of reading messages that asks HQ's database. It does so only while a card is on a member's screen.
- **Files and areas:** `app/api/messages/events/`, `lib/messages/`, `app/(app)/(shell)/messages/`.
