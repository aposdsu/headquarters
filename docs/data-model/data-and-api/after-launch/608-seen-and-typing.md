# HQ's data model: Data and API: #608 Seen and "Typing…" (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #608 Seen and "Typing…" (switch `messages`)

- **Preference:** `messages` in `server/preferences.ts`: `{ showSeen: boolean, showBar: boolean }`, both on to start. Saving it queues `messages-member`.
- **Jobs:** `messages-member` (built) also sends `showSeen`, which the `Inbox` passes on to the conversations it's in.
- **Worker:** `people.shows_seen`. Who has a conversation on screen is already in `people` (the send and deliver ticket). Messages `typing`, `seen`. Reading tells only people whose own last message was just read and who have the conversation on screen. A tab reports reading at most once every 3 seconds.
- **Files and areas:** `workers/messages/`, `app/(app)/(shell)/messages/`, Settings › Privacy.
