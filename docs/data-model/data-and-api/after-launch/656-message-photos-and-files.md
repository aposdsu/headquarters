# HQ's data model: Data and API: #656 Photos and files in messages, and a group's photo (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #656 Photos and files in messages, and a group's photo (switch `messages`)

- **HQ tables:** `chats.photo_file_id` written by `messages.save-details`. These files have no `stored_files` row.
- **Table in the object:** `files` (id, chat, sender, message, position, kind, name, type, size, width, height, place, created at). The total is kept in memory and corrected once a day from the bucket's own list.
- **R2 keys:** `c/{chat}/{file}`, small copies `c/{chat}/{file}/s`; deleted ones move to `k/…`.
- **Worker routes:** `PUT` and `GET /v1/files/{key}`, signed over the method, key, end time, size, type, name and whether it's a download. Upload: exact size, first bytes checked, streamed, never over a file that's there. Looking: ends at fixed times 12 to 24 hours ahead, `private, immutable`, `nosniff`, and `Content-Disposition: attachment` for everything but photos and PDFs.
- **From the browser:** `attach` (→ upload addresses), `links` (→ new addresses); `send` gains `files`.
- **Changed code:** `lib/prepare-upload.ts` (built) makes photos smaller; `server/csp.ts` (`img-src`, `connect-src`).
- **Files and areas:** `components/full-size-image.tsx`, `server/csp.ts`, `workers/messages/src/files.ts`; the `files` part in the contract, the Worker and the screens.
