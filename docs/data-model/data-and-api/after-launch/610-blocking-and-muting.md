# HQ's data model: Data and API: #610 Blocking and muting (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #610 Blocking and muting (switch `messages`)

- **Tables added:** `message_blocks` (primary key `blocker_member_id`, `blocked_member_id`, both → members cascade; `created_at`; index on `blocked_member_id`; check: not the same person).
- **Server functions:** `messages.block`, `messages.unblock` · any-member, no audit entry. A block raises the one-to-one's `version`; `messages.start-conversation` and `messages.add-people` read blocks both ways.
- **Jobs:** `messages.block` and `messages.unblock` queue `messages-member`, which also sends who the member blocked.
- **Worker:** `Inbox.blocked`, `Inbox.conversations.muted_until` (none, a time, or for good), compared with the clock whenever it matters, so there's no alarm; the list carries it, and the browser updates its count when the time comes. From the browser `mute` (`{ until }`, the time worked out in the chapter's time zone; at most 48 hours ahead, or for good) and `unmute` (HQ never knows). `Inbox.conversations.pinned` works the same way, with `pin-to-top` and `unpin-from-top`; `list` puts pinned ones first, all on its first page, and leaves them out of later pages.
- **Shares files with:** the groups ticket; build it straight after.
