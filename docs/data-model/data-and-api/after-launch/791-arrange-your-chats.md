# HQ's data model: Data and API: #791 Arrange your chats: pin, mute, archive, delete, unread, filters and swipes (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #791 Arrange your chats: pin, mute, archive, delete, unread, filters and swipes (switch `messages`)

- **HQ tables:** none. HQ never knows any of this.
- **`seats` gains:** `pinned_at`, `muted_until` (none, a time, or for good), `mentions_through`, `archived_n`, `cleared_n`, `marked_unread`. `visible` reads `cleared_n`.
- **From the browser:** `pin-chat`, `mute` (`{ until, mentions }`, worked out in the chapter's time zone, 48 hours ahead at most or for good), `archive`, `delete-chat`, `mark` (`{ chatIds, unread, upTo }`).
- A new message writes nothing for an archived chat: the list compares its number with `archived_n`.
- **To the browser:** a chat's `you` has `deleted` while a chat they deleted has nothing new, so every tab takes it off the list. `list` answers with `muteEnds`, when the first of their mutes ends, and the tab asks for the list again then: nothing is sent when a mute ends.
- Unmuting keeps the moment as `muted_until`, so what was written while it was muted is never pushed or emailed.
- **Files and areas:** The `arrange` part in the contract, the Worker and the screens; `app/(app)/(shell)/messages/` (the list's row).
