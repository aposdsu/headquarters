# HQ's data model: Data and API: #661 Mentions in groups (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #661 Mentions in groups (switch `messages`)

- **HQ tables:** none. The push route's body gains `mentionedIn`, and still never touches the database.
- **Worker:** `Conversation.messages` gains `mentions` (JSON: member id, start, length). `send` and `edit` gain `mentions`. An `Inbox` call for a new message, and `tell`, gain `mentionsYou`; such a `tell` is sent whatever the mark says, then sets the mark. `Inbox.conversations` gains `mentioned_by` (a display name, cleared on opening).
- **Files and areas:** `workers/messages/src/`, `lib/messages/protocol.ts`, `app/(app)/(shell)/messages/`, `app/api/messages/push/`.
