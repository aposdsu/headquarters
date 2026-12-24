# HQ's data model: Data and API: #610 Blocking someone (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #610 Blocking someone (switch `messages`)

- **Table added:** `message_blocks` (primary key `blocker_member_id`, `blocked_member_id`, both → members cascade; `created_at`; index on `blocked_member_id`; check: not the same person).
- **Server functions:** `messages.block`, `messages.unblock` · any-member, no audit entry. Each raises the one-to-one's `version` and queues `messages-member` for the blocker. `messages.start-chat` and `messages.add-people` read blocks both ways. Starting a chat with someone you blocked opens the one you have. One read, `peopleBlockedBy`, for Settings › Privacy. Deleting an account deletes the blocks it made and the ones about it.
- **Worker:** nothing new: the state from HQ already has `blocked`, and `visible` reads it.
- **Files and areas:** `server/db/schema.ts` (a new table), `server/actions/message-blocks.ts`, `server/messages/blocks.ts`, `server/members/forget.ts`, Settings › Privacy (its own list); the `blocking` part in the screens.
