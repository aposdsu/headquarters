# HQ's data model: Data and API: #794 Restore one damaged chat without touching the others (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #794 Restore one damaged chat without touching the others (switch `messages`)

- **HQ tables:** none.
- **HQ route:** `POST /api/messages/restored` (`{ chatId, restoredTo, run }`), signed with the `restore` key. It sends that chat's current state to the service at once, without the outbox, because previews have no QStash, and answers whether it arrived. It writes one audit entry for each run, "Restored a chat to 9:00 AM on Mar 14", with the chat's id and no names.
- **Export:** `GET /accounts/{account}/workers/durable_objects/namespaces/{namespace}/export` with `durable_object_name=chapter`, `jurisdiction=none` and `timestamp` (RFC 3339). It answers with a ZIP. Stop if `INCOMPLETE.txt` is in it, and open `main.sqlite` and its `-wal` with Node's own SQLite. Two exports at once and 10 a minute at most. The same can be done by hand with `cf durable-objects export` (1.2.0 or later), so `cf` isn't installed.
- **Workflow:** `.github/workflows/messages-restore.yml`, `workflow_dispatch` (which copy, HQ's address, chat, time, look or restore; the address starts as the live site's from `agency.json`, and a preview's is typed in), only from `main`, in the environment `messages-restore`, which asks for my approval. It uploads no artifact.
- **Calls,** signed with the `restore` key: `GET /v1/restore/{chat}/counts` (the only one the look step makes: numbers, and it can't write), then `POST /v1/restore/{chat}/start`, `/rows` (a few hundred, safe to repeat), `/finish`. The last clears the version of the chat the service holds, so any state from HQ is newer, and leaves the chat closed. The script then calls HQ's route, and the chat opens when its state arrives. The service never calls HQ for this, so the preview copy, which has no HQ address, works the same.
- **If a preview can't be called** from GitHub, changing anything about the chat there, such as its name, sends the state too. The runbook says so.
- **Recent writes** can be missing from a copy for a moment, so choose a time a few minutes before the damage.
- Neither the export nor 30-day recovery runs locally. Local tests use a database file the test makes.
- **Files and areas:** `scripts/messages/restore-chat.ts`, `app/api/messages/restored/`, `.github/workflows/messages-restore.yml`, `docs/runbooks/restore-a-chat.md`; the `restore` part in the contract and the Worker.
