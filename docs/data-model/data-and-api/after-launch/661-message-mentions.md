# HQ's data model: Data and API: #661 Mentions in groups (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #661 Mentions in groups (switch `messages`)

- **HQ tables:** none. The push route doesn't change: the `Inbox` words the push.
- **Worker:** `Conversation.messages` gains `mentions` (JSON: member id, start, length). `send` and `edit` gain `mentions`. In a group of up to 20, the call for a new message gains `mentionsYou`. In a larger one, `Conversation.people` gains `mentions` (JSON: each unread mention's message number and who wrote it, the newest 20; not ones added by editing; emptied as they read, and without those of a deleted message), and every `tell` carries it. Someone with the group on screen gets the mention with `pass`, like any message. Anyone else gets a `tell` whatever the mark says. If the mark alone would have held it back, the `tell` says `onlyMention`. When the `Inbox` has no mention in it left to handle (all from people the member blocked, or handled before), an `onlyMention` changes nothing: no push, no change to the list. The `Conversation` leaves the mark alone until the answer. If a mention was handled, it sets the new number, time and mute end then, and only if the mark is still the one from when it called. If none was, it does nothing and doesn't tell again. A retry works out `onlyMention` afresh. `Inbox.conversations` gains `mention_told`, the newest mention it has handled, so a repeat does nothing. It drops mentions by people the member blocked. `Inbox.conversations` gains `mentioned_by` (a display name, cleared on opening).
- **Files and areas:** `workers/messages/src/`, `lib/messages/protocol.ts`, `app/(app)/(shell)/messages/`.
