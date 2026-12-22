# HQ's data model: Data and API: #628 Groups as big as the whole chapter, and the group limit setting (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #628 Groups as big as the whole chapter, and the group limit setting (switch `messages`)

- **Setting:** `chapter_settings` key `messages:group-limit` (a whole number; no row means everyone in the chapter, 500 at most either way). `server/messages/group-limit.ts` is the one place it's read; the groups ticket's fixed 20 goes.
- **Server functions:** `message-settings.save({ mostPeople: number | null })` · the system admin only, a system action, audit entry "Set the most people in a message group to 40" (or "to everyone in the chapter"). `messages.start-conversation` and `messages.add-people` also take `{ everyone: true }` in place of `memberIds`, and answer `{ added, leftOut }` as counts.
- **Tables read:** `members`, `accounts`, `message_blocks`, `conversation_members` (`left_at`), the feature switch tables.
- **Worker:** `Conversation.people` gains `told_at` (cleared when they leave the screen). `Conversation.state` gains `large`, true above 20 people. Calls to an `Inbox`: `tell` (group name, sender's id and name, time; answers told or ignored) and `pass` (a live message, writes nothing). `Inbox.conversations` gains `large` and people count; for a large group last message is empty, unread is 0 or 1, and read up to is saved on leaving and at most once a minute.
- **Files and areas:** `workers/messages/`, `lib/messages/protocol.ts`, `server/messages/`, `server/actions/messages.ts`, `server/actions/message-settings.ts`, `app/(app)/(shell)/messages/`, the system admin's Settings.
