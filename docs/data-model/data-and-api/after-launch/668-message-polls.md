# HQ's data model: Data and API: #668 Polls in messages (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #668 Polls in messages (switch `messages`)

- **HQ tables:** none.
- **Worker:** `Conversation.messages` gains `poll` (JSON: options, whether more than one is allowed, when it ended); its question is the message's text. `poll_votes` (primary key message number, member id and option; `WITHOUT ROWID`, so a vote writes one row). From the browser: `send` gains `poll`; `vote` (`{ number, options }`, everything the member now chooses, so a repeat changes nothing); `end-poll`; `votes` (`{ number }` → who chose what). `vote` and `votes` make the same check as loading a message: in the conversation, not from before they were added, not deleted. The browser has one `vote` for a poll on its way at a time, then sends only the newest choice. Votes count with reactions, edits and deletions in `Inbox.counts`.
- **Passing on votes:** to people with the conversation on screen only, as with reactions. Above 20 people the `Conversation` notes that there are votes to pass on and sets its alarm for 5 seconds later, once for all that come in between.
- **Changed:** `erase` (a deleted account's votes), the report's copy (`poll` without votes), and `search` (options too).
- **Files and areas:** `workers/messages/src/conversation/`, `lib/messages/protocol.ts`, `app/(app)/(shell)/messages/`.
