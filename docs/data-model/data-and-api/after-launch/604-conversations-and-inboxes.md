# HQ's data model: Data and API: #604 Messages service: send, order, deliver and catch up (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #604 Messages service: send, order, deliver and catch up (switch `messages`)

- **HQ tables:** none.
- **Files and areas:** `workers/messages/src/conversation/`, `workers/messages/src/inbox/`, `lib/messages/protocol.ts`.
- **`Conversation` tables (SQLite in the object):** `state` (one row: id, kind, name, HQ's version, revision), `people` (member id, name, joined at message number, left at, read up to), `messages` (number, id unique, sender, text, sent at, edited at, deleted at, revision, indexed by revision), `owed` (deliveries to try again).
- **`Inbox` tables:** `state`, `conversations` (id, kind, name, last message, last at, unread, read up to, revision; indexed by last at).
- **Signed calls from HQ:** `PUT /v1/conversations/{id}` (whole state with its version).
- **From the browser over the connection:** `list`, `open`, `older`, `send`, `read`. **To the browser:** `list`, `conversation`, `message`, `changed`, `sent`, `refused`.
