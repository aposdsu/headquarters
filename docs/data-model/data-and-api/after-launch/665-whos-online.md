# HQ's data model: Data and API: #665 The green dot: who's online (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #665 The green dot: who's online (switch `messages`)

- **Preference:** `messages` in `server/preferences.ts` gains `showOnline: boolean`, on to start. `messages-member` also sends it.
- **Worker:** `Presence`, a new class with one object. Its one table, `online`, has the member id as its key (`WITHOUT ROWID`, so a change is one row), who they blocked, and when it was last confirmed. `set`, `clear`, and `list` (→ the ids confirmed in the last 15 minutes that haven't blocked the one asking).
- **`Inbox`:** calls `set` only while a tab is visible and the setting is on: when the first visible tab appears, when the setting is turned on, when the member's blocks change, and when a tab says it's still there. `clear` when the last visible tab is hidden or closed, when the setting is turned off, and when access ends. It saves that they're on the list before calling `set`, so one whose answer was lost is still cleared, and `clear` is sent once. `clear`, and a `set` that adds a block while they're on the list, are never stopped by the daily limits; unblocking waits for the next ordinary `set`. Either is tried again from the alarm if it fails, with what's true then, so an old `set` can't follow a `clear`. It takes out anyone the member blocked before answering, and answers nothing while their setting is off. It asks `Presence` at most once in 45 seconds, however many tabs ask.
- **From the browser:** `here` (every 10 minutes while the tab is visible), `online` (on opening Messages or the window, then once a minute while its list or a conversation is visible → member ids). **Never** a call to HQ.
- **Files and areas:** `workers/messages/src/presence/`, `workers/messages/src/inbox/`, `lib/messages/protocol.ts`, `app/(app)/(shell)/messages/`, Settings › Privacy.
- **Its own small PR first:** `Presence` is a new class, and once the deploy ticket is live, a new class can't be in the same PR as other changes to the Worker. So the empty class and its migration go in first.
- **Shares files with:** the Seen, blocking and desktop window tickets; build it straight after.
