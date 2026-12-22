# HQ's data model: Data and API: #661 Mentions in groups (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #661 Mentions in groups (switch `messages`)

- **HQ tables:** none. The push route doesn't change: the `Inbox` words the push.
- **Worker:** `Conversation.messages` gains `mentions` (JSON: member id, start, length). `send` and `edit` gain `mentions`. In a group of up to 20, the call for a new message gains `mentionsYou`. In a larger one, `Conversation.people` gains `mentions` (JSON: each unread mention's message number and who wrote it, the newest 20; not ones added by editing; emptied as they read), and every `tell` carries it. A message that mentions someone sends them a `tell` whatever the mark says, then sets the mark. `Inbox.conversations` gains `mention_told`, the newest mention it has handled, so a repeat does nothing. It drops mentions by people the member blocked. `Inbox.conversations` gains `mentioned_by` (a display name, cleared on opening).
- **Files and areas:** `workers/messages/src/`, `lib/messages/protocol.ts`, `app/(app)/(shell)/messages/`.
