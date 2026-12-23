# HQ's data model: Data and API: #609 Reactions, editing for 5 minutes, and deleting (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #609 Reactions, editing for 5 minutes, and deleting (switch `messages`)

- **HQ tables:** none.
- **Tables in the object:** `reactions`, `earlier_wording`. `messages` has its edited and deleted times already.
- **From the browser:** `react`, `edit`, `delete`, each naming the message's id. A reaction must be exactly one emoji (`^\p{RGI_Emoji}$`, `v` flag), so the picker changes nothing here.
- **In `due`:** erase a deleted message's text after 14 days.
- **Files and areas:** The `changes` and `reactions` parts in the contract, the Worker and the screens; the message's options (they become a list other parts add to).
