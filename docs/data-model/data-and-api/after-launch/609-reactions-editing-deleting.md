# HQ's data model: Data and API: #609 Reactions, editing for 5 minutes, and deleting (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #609 Reactions, editing for 5 minutes, and deleting (switch `messages`)

- **HQ tables:** none.
- **Worker:** `Conversation.reactions` (primary key message number and member), `earlier_wording` (message number, text, replaced at). From the browser: `react`, `edit`, `delete`. A reaction must be exactly one emoji (`^\p{RGI_Emoji}$`, `v` flag), so the emoji picker's ticket changes nothing here.
- **Files and areas:** `workers/messages/src/conversation/`, `app/(app)/(shell)/messages/`.
