# HQ's data model: Data and API: #656 Photos and files in messages, and a group's photo (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #656 Photos and files in messages, and a group's photo (switch `messages`)

- **HQ tables:** `chats.photo_file_id` written by `messages.save-details` and, for a chapter chat, `chapter-chats.save-details`. These files have no `stored_files` row.
- **Tables in the object:** `uploads`, `files`, `chat_photos`, `report_files`, `erasing` and `space`, as in [Messages](../../messages.md#in-the-worker).
- **R2 keys:** `c/{chat}/{file}`, small copies `c/{chat}/{file}/s`; deleted ones move to `k/…`.
- **Worker routes:** `PUT` and `GET /v1/files/{key}`, signed over the method, key, end time, size, type, name and whether it's a download. Upload: exact size, first bytes checked, streamed, never over a file that's there. Looking: ends at fixed times 12 to 24 hours ahead, `private, immutable`, `nosniff`, and `Content-Disposition: attachment` for everything but photos and PDFs.
- **From the browser:** `attach` (→ upload addresses, each good for one try; `insteadOf` asks for another in a failed one's place, one file for each, and counts against the day's 30 only once it's been tried again 3 times, and `chatPhoto` is for a chat's own photo), `links` (→ new addresses); `send` gains `files`, and its answer has the message, since only the service can sign its addresses.
- **Changed code:** `lib/prepare-upload.ts` draws a photo again in two sizes (`drawCopies`), always, so nothing of where it was taken is left; `server/csp.ts` (`img-src` and `connect-src` gain the service's address, only where HQ has one).
- **Files and areas:** `components/full-size-image.tsx` and `components/ui/zoom-image.tsx`, `app/(app)/(shell)/messages/files/`, `server/csp.ts`, `workers/messages/src/files.ts`; the `files` part in the contract, the Worker and the screens.
