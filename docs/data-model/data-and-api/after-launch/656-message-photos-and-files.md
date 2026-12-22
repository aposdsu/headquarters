# HQ's data model: Data and API: #656 Photos and files in messages (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #656 Photos and files in messages (switch `messages`)

- **HQ tables:** none. These files have no `stored_files` row.
- **Setting:** `chapter_settings` key `messages:space` (whole gigabytes; no row means 5).
- **Server functions:** `message-settings.save({ spaceGb })` · the system admin only, a system action, audit entry "Set the space for photos and files in messages to 5 GB".
- **Jobs:** `messages-space` sends the limit to the Worker when it's saved, and in the sweep; the sweep also stores the real total in `usage:messages` and the file storage meter adds it.
- **R2 keys:** `c/{conversationId}/{fileId}`; deleted ones move to `k/{conversationId}/{fileId}`.
- **`Conversation` table:** `files` (id, sender, message number or none, kind photo | file, name, type, size, width, height, place, created at, position; indexed by message number).
- **`Space`,** a new class with one object: bytes used and the limit. `reserve` (answers yes or full), `release`.
- **Worker routes:** `PUT /v1/files/{key}` and `GET /v1/files/{key}`, each with an end time and signature in the address (HMAC-SHA256, `MESSAGES_FILE_SECRET`, with an optional `_NEXT`). The signature covers the method, key, end time, size, type, name and whether it's a download, and the address carries them, so the Worker needs nothing else to check against. Upload: exact size, first bytes checked against the type, streamed, written only if neither `c/` nor `k/` holds that file. After writing it looks in `k/` again and deletes what it wrote if the file is there, so a slow second upload can't land after the message was deleted. Looking: ends at fixed times 12 to 24 hours ahead, `private, immutable`, `nosniff`, and `Content-Disposition: attachment` for everything except photos. A photo's Download has an address of its own that adds it, because browsers ignore `download` on another site's address.
- **Signed calls from HQ:** `PUT /v1/space` (`{ limitBytes }`), `GET /v1/space` (→ the real total, from listing the bucket).
- **From the browser:** `attach` (`{ id, conversationId, name, type, size, width?, height? }` → an upload address), `links` (new addresses for a message's files); `send` gains `files`.
- **Files and areas:** `workers/messages/`, `lib/messages/`, `lib/prepare-upload.ts` (makes photos smaller, already built), `app/(app)/(shell)/messages/`, `server/csp.ts` (`img-src` and `connect-src`), `server/actions/message-settings.ts`, the system admin's Settings.
- **Shares files with:** the reactions, editing and deleting ticket (a message's parts and its deletion); build it straight after.
