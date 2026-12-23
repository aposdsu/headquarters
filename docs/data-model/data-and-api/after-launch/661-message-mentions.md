# HQ's data model: Data and API: #661 Mentions (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #661 Mentions (switch `messages`)

- **HQ tables:** none.
- **Worker:** `messages.mentions` (JSON: member id, start, length). Who mentioned someone is worked out from unread messages when their list is made, so nothing more is stored. `send` and `edit` gain `mentions`.
- **Files and areas:** The `mentions` part in the contract, the Worker and the screens; the `push` part's wording.
