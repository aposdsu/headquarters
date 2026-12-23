# HQ's data model: Data and API: #667 Event cards in messages (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #667 Event cards in messages (switch `messages`)

- **HQ tables:** none new. **Read:** the events asked for, their calendars' access, sign-ups and waiting lists, all at once. Who may see and join is `canSeeEvent`, `mayJoinEvent`, `signUpWindow`, `isFull` and `standingOf` (built).
- **Changed code:** where a member stands is worked out inside the event page today. It moves to one function in `server/events.ts` that the page and the card both use.
- **Route:** `GET /api/messages/events?ids=` (up to 10; the ones the member may not see are left out).
- **Server function:** `events.sign-up` (built).
- **Worker:** nothing. The message holds only the address. This is the one part of reading messages that asks HQ's database, and never on a timer.
- **Files and areas:** `app/api/messages/events/`, `server/events.ts`, `app/(app)/(shell)/events/[id]/page.tsx`; the `events` part in the screens.
