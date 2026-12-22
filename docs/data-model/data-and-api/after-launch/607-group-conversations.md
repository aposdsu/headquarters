# HQ's data model: Data and API: #607 Group conversations (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #607 Group conversations (switch `messages`)

- **Tables written:** `conversations`, `conversation_members`. The count is checked with the conversation's row locked. Each change raises `version`.
- **Server functions:** `messages.add-people`, `messages.remove-person`, `messages.leave`, `messages.rename` · any-member who is in the group, no audit entry.
- **Worker:** `Conversation.events` (joined, left, removed, renamed; ordered with messages). HQ's state for a group also names who can remove people.
- **Shares files with:** the page and blocking tickets (`server/actions/messages.ts`, `app/(app)/(shell)/messages/`).
