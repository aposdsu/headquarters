# HQ's data model: Data and API: #793 Event chats: a chat people join once they've signed up (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #793 Event chats: a chat people join once they've signed up (switch `messages`)

- **Tables written:** `chats` (`event_id` or `series_id`, `archived_at`), `chat_members`. No new table.
- **Server functions:** `messages.join-event-chat`; `messages.leave` takes event chats too · any-member, no audit entry. `events.create` and `events.update` make the chat (`chat`: 'one' or 'each'). Everything that changes an event's list or who runs it calls `followEventChat(tx, eventId, signedUp)`, or `followEventChats` once for several events: signing up, checking in, volunteering to chair, `events.add-to-list`, `takeHeldSpot`, `events.update`, approving a suggestion, and `fillSpot`, which every way off the list ends with. `events.sign-up` and an event's card answer with the chat they can join or open.
- **Preference:** `messages.joinEventChats` (built, off to start).
- **Jobs:** the daily sweep finds event chats a week past their last date with no `archived_at` and queues one `messages-archive` job, which makes one call. `event-changed` and `event-cancelled` also queue the chat's state with the line, keyed by the event and its change. Whoever has to come into a chat while another change holds their row is added right after by `messages-event-chats`, so no save waits for them.
- **Signed call:** `POST /v1/chats/archive` (`{ chatIds }`: archives for everyone who hasn't pinned it). An event's change is a line beside the chat's state, like any other, with `day` ("Sat, Mar 20") when a chat for several dates has news of only one.
- **Route:** `GET /events/series/[id]` leads "View event" in a chat for several dates to the next one the member may see, or the last, and to the calendar while Messages is off for them.
- **A suggested event's chat** is made with nobody in it, and its organiser and chairs come in when it's approved.
- **What they see:** `sees_from` is when the chat was made, for everyone and every time they join.
- **Files and areas:** `server/actions/event-chats.ts`, `server/messages/event-chats.ts`, `server/actions/events.ts`, `server/waitlist.ts`, `server/jobs/work/event-changed.ts`, `event-cancelled.ts`, the event form and page; the `events` part in the screens.
