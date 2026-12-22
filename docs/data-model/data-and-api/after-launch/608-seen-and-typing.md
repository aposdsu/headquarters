# HQ's data model: Data and API: #608 Seen and "Typing…" (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #608 Seen and "Typing…" (switch `messages`)

- **Preference:** `messages` in `server/preferences.ts`: `{ showSeen: boolean, showBar: boolean }`, both on to start. Saving it queues `messages-member`.
- **Jobs:** `messages-member` (sends one member's choices to their Inbox and conversations; also used by blocking and push).
- **Signed call:** `PUT /v1/members/{id}`.
- **Worker:** `people.shows_seen`; who has a conversation on screen is kept in the connection's attachment. Messages `viewing`, `typing`, `seen`.
- **Files and areas:** `workers/messages/`, `app/(app)/(shell)/messages/`, Settings › Privacy.
