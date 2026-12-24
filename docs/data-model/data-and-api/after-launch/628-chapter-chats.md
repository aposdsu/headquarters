# HQ's data model: Data and API: #628 The chapter's chats: people from groups, positions and account types (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #628 The chapter's chats: people from groups, positions and account types (switch `messages`)

- **Table added:** `chat_audiences` (one of `account_type_id`, `group_id`, `position_id`; `chat_id` → chats cascade). **Column added:** `chats.waiting`. `chats.everyone`, `earlier_visible_since` and `read_only_until` are built.
- **Server functions:** `chapter-chats.create` · manage-chapter-chats. `chapter-chats.set-people`, `chapter-chats.set-earlier`, `chapter-chats.delete` · a group admin in that chat now, or manage-chapter-chats. `chapter-chats.undo-delete` · whoever deleted it, within 10 minutes. `chapter-chats.save-details` · someone in the chat its edit permission lets. One audit entry each.
- **Reads:** `chatSettings(db, access, chatId)`, the only thing a holder outside the chat gets. It never calls the Worker. `audienceChoices` (what a chat can be for, for a holder or that chat's group admin), `listChapterChats` (every one, or a group's, for a holder) and `whatChatIsFor` (its names, for the people in it).
- **Shared function:** `followChapterChats(tx)`, called in the same transaction by `keepingAccessInStep` (`server/messages/access.ts`), which already wraps every change to a position's holders, a group, a position, an account type, a member's removal, a term carried over and the `messages` switch. Getting an account (`onboarding.ts`), a switch changed from the command line and the daily sweep call it too. It leaves out chats that can only be read. Adding someone needs the switch and an account; taking someone out needs the chat to no longer reach them, and nothing else. Who's reached comes from `loadReach` in `server/audience.ts`, for today. Between terms it's the nearest day of the term marked current, so a break empties no chat.
- **Every account type but the last in the graduation order** is the whole chapter's chat (`chats.everyone`), and one that comes with another chosen type counts as chosen. Choosing that last one too makes an ordinary mix.
- **A full chat:** 500 counts everyone it's for, with an account or not. `chats.waiting` keeps how many who could be in it don't fit, and `chapter-chats.full` is logged as HQ when it goes up.
- **A deleted group or position** is taken out of a chat, with a line. If that would leave nobody, the chat can only be read for 30 days instead, and the daily sweep then deletes it and has the Worker erase it (`messages-chat-deleted`, the Worker's `delete-chat` call).
- **What new people see:** `chat_members.sees_from`, set once as someone joins, by `chatPeople`: `earlier_visible_since` if they've never been in the chat and it's on, or that moment.
- **Worker:** nothing new. The periods and the lines come with the state.
- **Files and areas:** `server/db/schema.ts` (a new table), `server/actions/chapter-chats.ts`, `server/messages/chapter-chats.ts`, the actions named above (one call each), the group's page in Groups and positions; the `chapter` part in the screens.
