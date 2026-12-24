# HQ's data model: Data and API: #794 Restore one damaged chat without touching the others (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #794 Restore one damaged chat without touching the others (switch `messages`)

- **HQ tables:** none.
- **HQ routes,** signed with the `restore` key. `GET /api/messages/restored/{chat}` answers whether HQ has the chat (`{ known }`) and is asked before the chat is closed, because only HQ's state opens it. `POST /api/messages/restored` (`{ chatId, restoredTo, run }`) sends that chat's current state to the service at once, without the outbox, because previews have no QStash, and answers whether it arrived. It writes one audit entry for each run, "Restored a chat to 9:00 AM on Mar 14", with the chat's id and no names. `restoredTo` is null when a chat is only opened as it is: "Opened a chat again after a restore that stopped".
- **Export:** `GET /accounts/{account}/workers/durable_objects/namespaces/{namespace}/export` with `durable_object_name=chapter`, `jurisdiction=none` and `timestamp` (RFC 3339). It answers with a ZIP. Stop if `INCOMPLETE.txt` is in it, and open `main.sqlite` and its `-wal` with Node's own SQLite. Two exports at once and 10 a minute at most. The same can be done by hand with `cf durable-objects export` (1.2.0 or later), so `cf` isn't installed.
- **Workflow:** `.github/workflows/messages-restore.yml`, `workflow_dispatch` (which copy, HQ's address, chat, time, and look, restore or open; the address starts as the live site's from `agency.json`, and a preview's is typed in), only from `main`, in the environment `messages-restore`, which asks for my approval. It uploads no artifact.
- **Calls,** signed with the `restore` key. The look step makes only the first two, which can't write:
  - `GET /v1/restore/{chat}/counts`: how many messages there are now, and whether the chat is closed.
  - `POST /v1/restore/{chat}/compare` (rows of any table of the copy): how many messages are missing here, how many are damaged, and about how many rows putting these back would write. Only the service knows which mustn't come back, so the script can't work it out from totals.
  - `POST /v1/restore/{chat}/start` (`{ run, restoredTo, newest }`): closes the chat. It answers `closed: false`, and nothing can be put back, when HQ deleted the chat. While places from an earlier run are back, it refuses a copy of another time and answers the one to carry on with (`onlyTo`). `restoredTo` is null when a chat is only opened as it is.
  - `POST /v1/restore/{chat}/rows` (up to 500, safe to repeat): the chat's own row, then what belongs to messages, the messages in order, and people's places. Restores write at most 50,000 rows a day, half of the free plan's. Past that it puts nothing back and answers when it may go on (`until`), and the run is started again after that.
  - `POST /v1/restore/{chat}/finish` (`{ run, opensWith }`): everything is back, and the chat stays closed.
- **What opens it:** HQ's route sends the chat's state with the run in `restored`. With `opensWith: "asked"`, only that one opens the chat, at the version the service holds or a newer one, never an older one. The answer says `closed: true` while the chat still is. When the service holds a higher number than HQ, HQ raises its own past it and sends again.
- **If a preview can't be called** from GitHub, `opensWith: "newer"` takes the next newer state HQ sends by itself, so changing something about the chat there, such as its name, opens it. The runbook says so. The service never calls HQ.
- **Recent writes** can be missing from a copy for a moment, so choose a time a few minutes before the damage.
- Neither the export nor 30-day recovery runs locally. Local tests use a database file the test makes.
- **Files and areas:** `scripts/messages/restore-chat.ts`, `app/api/messages/restored/`, `.github/workflows/messages-restore.yml`, `docs/runbooks/restore-a-chat.md`; the `restore` part in the contract and the Worker.
