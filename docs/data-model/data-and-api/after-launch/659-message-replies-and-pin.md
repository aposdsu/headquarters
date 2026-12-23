# HQ's data model: Data and API: #659 Replies and the pinned message (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #659 Replies and the pinned message (switch `messages`)

- **HQ tables:** none.
- **Worker:** `messages.reply_to` and `chats.pinned_message` hold a message's id. A quote is worked out for each person with `visible`, never stored.
- **From the browser:** `pin` (a message's id or none); `send` gains `replyTo`; `open` gains `around`, which answers with 25 messages on each side.
- **Files and areas:** The `replies` and `pinned` parts in the contract, the Worker and the screens.
