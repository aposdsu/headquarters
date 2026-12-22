# HQ's data model: Data and API: #660 Search inside a conversation (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #660 Search inside a conversation (switch `messages`)

- **HQ tables:** none.
- **Worker:** from the browser `search` (`{ conversationId, text }`, sent 400 ms after typing stops → up to 50 results and the rows read). `LIKE` with its wildcards escaped, over the newest 20,000 messages. No index is added. `Inbox.counts` gains searches and rows read today.
- **Files and areas:** `workers/messages/src/`, `app/(app)/(shell)/messages/`.
- **Shares files with:** the replies ticket (going to a message); build it straight after.
