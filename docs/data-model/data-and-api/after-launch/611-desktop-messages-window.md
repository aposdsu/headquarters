# HQ's data model: Data and API: #611 The Messages bar and window on computers (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #611 The Messages bar and window on computers (switch `messages`)

- **Tables read:** `member_preferences` (`messages.showBar`).
- **Routes:** none new. The unread count comes from the connection, a moment after the page.
- **Files and areas:** the app shell, `app/(app)/(shell)/messages/` (its shared parts), Settings › Privacy.
- **Shares files with:** the Seen ticket (the Privacy box and the preference).
