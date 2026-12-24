# HQ's data model: Data and API: #792 Who can do what in a chapter chat, and its group admins (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #792 Who can do what in a chapter chat, and its group admins (switch `messages`)

- **Table added:** `chat_permission_audiences` (`chat_id` → chats cascade, `permission`, one of `account_type_id`, `group_id`, `position_id`). `chats.permissions` is built. **Column added:** `chat_members.reached_by`, which of the settings that are 'some' reach that person.
- **Server functions:** `chapter-chats.set-permission`, `chapter-chats.set-admin` · a group admin in that chat now, or manage-chapter-chats. One audit entry each.
- **State sent to the Worker:** for each person, what the six settings come to. The Worker never learns about groups or positions.
- **Worker:** `remove` (`{ messageId }`), checked with `may`. It keeps the text 14 days, as deleting does, and queues `POST /api/messages/removed` in `due`, with who did it, until HQ has written the audit entry, by its key. No row the chat is read from holds who removed it.
- **`removed` in HQ:** signed by the service, no sign-in, and answered with Messages off too. One entry for a key, as `chapter-chats.remove-message`, with when it was removed.
- **Changed code:** `followChapterChats` also works out the settings' people, compares them with `reached_by`, and raises `version` when anyone's changed. What was deleted goes from the settings, and one left with nobody becomes 'admins'. Each setting that lost something gets an audit entry, which says HQ did it.
- **Files and areas:** `server/db/schema.ts` (a new table), `server/actions/chapter-chats.ts`, `server/messages/chapter-chats.ts`, `app/api/messages/removed/`; the `permissions` and `remove` parts in the contract, the Worker and the screens.
