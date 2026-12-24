# HQ's data model: Data and API: #668 Polls in messages (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #668 Polls in messages (switch `messages`)

- **HQ tables:** none.
- **Worker:** `messages.poll` (JSON: options, more than one, ended at); the question is the message's text. `votes` (`WITHOUT ROWID`), one row for each person with all they choose. From the browser: `send` gains `poll`; `vote` (`{ messageId, options }`, everything the member now chooses); `end-poll` (`{ messageId, ended }`, its maker's alone; opened again within 5 minutes, for Undo); `voters`, for whoever may vote there.
- The part gives search, the report's copy and erasing an account what they need, as every part does.
- **Files and areas:** The `polls` part in the contract, the Worker and the screens.
