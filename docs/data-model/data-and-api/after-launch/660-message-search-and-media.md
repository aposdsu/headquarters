# HQ's data model: Data and API: #660 Search inside a chat, and its photos, links and files (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #660 Search inside a chat, and its photos, links and files (switch `messages`)

- **HQ tables:** none.
- **From the browser:** `search` (`{ chatId, text }`, sent 400 ms after typing stops → up to 50 results), `media` (`{ chatId, kind, before }`).
- **Worker:** reads the newest 20,000 messages, 5,000 at a time, letting other work in between, and compares lowercased text in code. Not `LIKE`: Cloudflare allows it 50 bytes. No index. Media reads `files` by chat. Each part gives search its own words, so a poll's options are found once polls are built.
- **Files and areas:** The `search` and `media` parts in the contract, the Worker and the screens.
