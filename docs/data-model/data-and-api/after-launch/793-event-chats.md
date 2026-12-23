# HQ's data model: Data and API: #793 Event chats: a chat people join once they've signed up (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #793 Event chats: a chat people join once they've signed up (switch `messages`)

- **Tables written:** `chats` (`event_id` or `series_id`, `archived_at`), `chat_members`. No new table.
- **Server functions:** `messages.join-event-chat`; `messages.leave` takes event chats too · any-member, no audit entry. `events.create` and `events.update` make the chat. `events.sign-up`, `events.cancel-sign-up`, taking someone off the list, `takeHeldSpot` and `putOnList` call `followEventChat(tx, eventId)`.
- **Preference:** `messages.joinEventChats` (built, off to start).
- **Jobs:** the daily sweep finds event chats a week past their last date with no `archived_at` and makes one call. `event-changed` and `event-cancelled` also queue the chat's state with the line, keyed by the event and its change.
- **Signed call:** `POST /v1/chats/archive` (`{ chatIds }`: archives for everyone who hasn't pinned it). An event's change is a line beside the chat's state, like any other.
- **What they see:** `sees_from` is when the chat was made, for everyone and every time they join.
- **Files and areas:** `server/actions/event-chats.ts`, `server/messages/event-chats.ts`, `server/actions/events.ts`, `server/waitlist.ts`, `server/jobs/work/event-changed.ts`, `event-cancelled.ts`, the event form and page; the `events` part in the screens.
