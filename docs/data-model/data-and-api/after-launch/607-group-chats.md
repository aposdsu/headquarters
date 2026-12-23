# HQ's data model: Data and API: #607 Groups: people, group admins, names and leaving (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #607 Groups: people, group admins, names and leaving (switch `messages`)

- **Tables written:** `chats`, `chat_members`, with the chat's row locked while its people are counted. Each change raises `version`.
- **Server functions,** in a file of their own: `messages.add-people`, `messages.remove-person`, `messages.leave`, `messages.set-admin`, `messages.save-details` · any-member in the group, checked with `may` and `is_admin`, no audit entry.
- **Worker:** `PUT /v1/chats/{id}` compares the old people with the new and writes the lines: joined, left, removed, renamed, made an admin. Several at once are one line.
- **Files and areas:** `server/actions/message-groups.ts`, `server/messages/chats.ts`; the `people` part in the contract, the Worker and the screens.
