# HQ's data model: Data and API: #607 Groups: people, group admins, names and leaving (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #607 Groups: people, group admins, names and leaving (switch `messages`)

- **Tables written:** `chats` (`details_set` too), `chat_members`, with the chat's row locked while its people are counted. Each change raises `version` and makes its line. Adding someone back makes a new row.
- **Server functions,** in a file of their own: `messages.add-people`, `messages.remove-person`, `messages.leave`, `messages.set-admin`, `messages.save-details` · any-member in the group, checked with `may` and `is_admin`, no audit entry. One read, `nextGroupAdmin`: who becomes a group admin if this member leaves now, for the question before they do.
- **Worker:** nothing new: the lines come with the state, one for each change, however many people it was.
- **Files and areas:** `server/actions/message-groups.ts`, `server/messages/chats.ts`; the `people` part in the contract, the Worker and the screens.
