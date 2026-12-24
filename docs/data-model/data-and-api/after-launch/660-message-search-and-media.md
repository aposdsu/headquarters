# HQ's data model: Data and API: #660 Search inside a chat, and its photos, links and files (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #660 Search inside a chat, and its photos, links and files (switch `messages`)

- **HQ tables:** none.
- **From the browser:** `search` (`{ chatId, text }`, 2 to 100 characters, sent 400 ms after typing stops → up to 50 results), `media` (`{ chatId, kind, before }` → 30 at a time, and whether there are more). A message's photos, files or links are never cut between two pages, so a page can have a few less.
- **Worker:** reads the newest 20,000 messages, 2,000 at a time, letting other work in between, and compares lowercased text in code: a message's words, a poll's options and its files' names. Before each 2,000 it looks again at what the person may see, and what was found is read and compared again before it's sent. It ends when its tab closes, or when that tab searches again (the older one is refused as `too-fast`); what it read counts toward the day either way. Not `LIKE`: Cloudflare allows it 50 bytes. No index for search. A search that goes through all 20,000 reads about 20,000 rows, and 2 more for each file. Media finds messages by three indexes on `messages`, of only those with a website in their text, with photos and with other files, and reads the names and sizes from `files`. A page reads 60 to 400 rows. Each index costs one row written for a message that's in it, and none for any other.
- **Files and areas:** The `search` and `media` parts in the contract, the Worker and the screens.
