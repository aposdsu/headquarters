# HQ's data model: Data and API: #667 Event cards in messages (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #667 Event cards in messages (switch `messages`)

- **HQ tables:** none new. **Read:** the events asked for, their calendars' access, sign-ups and waiting lists, all at once. Who may see and join is `canSeeEvent`, `mayJoinEvent`, `signUpWindow`, `isFull` and `waitingOn` (built).
- **Changed code:** where a member stands is worked out inside the event page today. It moves to `memberStanding` in `server/event-standing.ts`, which the page and the card both use. It's a file of its own because `server/waitlist.ts` reads `server/events.ts`.
- **Routes:**
  - `GET /api/messages/events?ids=` (up to 10; the ones the member may not see are left out). It answers in lines of JSON: the cards at once, then what each overlaps in the member's own Google Calendar, once Google answers, for members who connected it.
  - `GET /api/messages/events?upcoming=1`: the events the member could share, soonest first.
  - `POST /api/messages/events` with an event and a chat's people: whether everyone in it may see the event, for the line that tells the sender. It changes nothing.
- **Server function:** `events.sign-up` (built).
- **Worker:** `messages.card` holds `{ kind: "event", eventId }` and nothing else about the event. `send` takes the event's id as `event`, needs "add" as well as "write", and gives it back as the message's `card`. An event's address in the text is only a link. This is the one part of reading messages that asks HQ's database, and never on a timer.
- **Files and areas:** `app/api/messages/events/`, `server/messages/event-cards.ts`, `server/event-standing.ts`, `server/calendar-view.ts` (reading events by id), `app/(app)/(shell)/events/[id]/page.tsx`, `workers/messages/src/`; the `events` part in the screens.
