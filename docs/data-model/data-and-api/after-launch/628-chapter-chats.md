# HQ's data model: Data and API: #628 The chapter's chats: people from groups, positions and account types (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #628 The chapter's chats: people from groups, positions and account types (switch `messages`)

- **Table added:** `chat_audiences` (one of `account_type_id`, `group_id`, `position_id`; `chat_id` → chats cascade). `chats.everyone`, `earlier_visible_since` and `read_only_until` are built.
- **Server functions:** `chapter-chats.create` · manage-chapter-chats. `chapter-chats.set-people`, `chapter-chats.set-earlier`, `chapter-chats.delete` · a group admin in that chat now, or manage-chapter-chats. `chapter-chats.undo-delete` · whoever deleted it, within 10 minutes. `chapter-chats.save-details` · someone in the chat its edit permission lets. One audit entry each.
- **Read:** `chatSettings(db, access, chatId)`, the only thing a holder outside the chat gets. It never calls the Worker.
- **Shared function:** `followChapterChats(tx, memberIds?)`, called in the same transaction by every action that calls `followAccountTypes` or changes a position's holders, a group or a position (`groups.ts`, `members.ts`, `officer-table.ts`, `member-update.ts`, `import-people.ts`, `graduation.ts`, `transitions.ts`, `account-types.ts`), by getting an account (`onboarding.ts`), by turning the `messages` switch on for anyone, by `server/term-start.ts` once a term is carried over, and by the daily sweep. It leaves out chats that can only be read. Adding someone needs the switch and an account; taking someone out needs the chat to no longer reach them, and nothing else. Who's reached comes from `server/audience.ts`.
- **What new people see:** `chat_members.sees_from`, set once as someone joins, by `chatPeople`: `earlier_visible_since` if they've never been in the chat and it's on, or that moment.
- **Worker:** nothing new. The periods and the lines come with the state.
- **Files and areas:** `server/db/schema.ts` (a new table), `server/actions/chapter-chats.ts`, `server/messages/chapter-chats.ts`, the actions named above (one call each), the group's page in Groups and positions; the `chapter` part in the screens.
