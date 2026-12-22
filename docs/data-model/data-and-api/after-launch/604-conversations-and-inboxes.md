# HQ's data model: Data and API: #604 Messages service: send, order, deliver and catch up (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #604 Messages service: send, order, deliver and catch up (switch `messages`)

- **HQ tables:** none.
- **Files and areas:** `workers/messages/src/conversation/`, `workers/messages/src/inbox/`, `lib/messages/protocol.ts`.
- **`Conversation` tables (SQLite in the object):** `state` (one row: id, kind, name, HQ's version, revision), `people` (member id, name, joined at message number, left at, read up to, on screen since), `messages` (number, id unique, sender, text, sent at, edited at, deleted at, revision, indexed by revision), `owed` (deliveries to try again).
- **`Inbox` tables:** `state` (one row: the member's name, whether they may use messages and may send, HQ's number for this state, access ended at, revision), `conversations` (id, kind, name, last message, last at, unread, read up to, revision; indexed by last at).
- **Signed calls from HQ:** `PUT /v1/conversations/{id}` (whole state with its version, and whether it takes messages), `PUT /v1/members/{id}` (the member's whole state with its number; later tickets add fields), `POST /v1/members/close` (`{ memberIds, endedAt }`, 40 at a time).
- **Which tab shows what:** each connection's attachment names the conversation its tab has on screen. The `Inbox` tells the `Conversation` when the first tab opens it and the last one leaves. If the `Conversation` reaches an `Inbox` that has no such tab, the answer says so and it's cleared.
- **From the browser over the connection:** `list`, `open`, `leave`, `older`, `send`, `read`. **To the browser:** `list`, `conversation`, `message`, `changed`, `sent`, `refused`.
