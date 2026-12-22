# HQ's data model: Data and API: #659 Replies and the pinned message (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #659 Replies and the pinned message (switch `messages`)

- **HQ tables:** none.
- **Worker:** `Conversation.messages` gains `reply_to` (a message number). `Conversation.state` gains `pinned_number`. `Conversation.events` gains `pinned`. From the browser: `pin` (`{ number }` or none; counts with reactions, edits and deletions); `send` gains `replyTo`; `open` gains `at`, which answers with 25 messages on each side; `newer`, like `older`.
- **Files and areas:** `workers/messages/src/conversation/`, `app/(app)/(shell)/messages/`.
- **Shares files with:** the photos and files ticket and the blocking ticket.
