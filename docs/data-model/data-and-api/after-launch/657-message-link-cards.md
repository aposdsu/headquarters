# HQ's data model: Data and API: #657 Link cards in messages (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #657 Link cards in messages (switch `messages`)

- **HQ tables:** none. `link_previews` isn't used.
- **Worker:** `LinkReader`, one object for each address, reads the page and answers `ChapterMessages`, which keeps it 10 minutes for that sender. `messages.card` holds the address, site, title and the picture's file id. The picture is a `files` row erased after 90 days.
- **Route:** `POST /api/messages/google-file` (any member with the switch → the file's name, only if HQ can read it for them), using `checkLinkedFile` (built).
- **From the browser:** `read-link` (`{ address }`), `remove-card`; `send` gains `card: true | false`.
- **Shared with HQ's reader:** what both need from `server/links/address.ts`, `check.ts` and `preview.ts` moves to `lib/links/` with its tests. The page is read with `HTMLRewriter`, part of Workers. The first 1 MB is read, because YouTube's title is about 830 KB in.
- **Pages checked on 2026-12-22:** Zoom, Google Meet, a shared and an unshared Google Doc, Google Maps, YouTube, an Instagram profile. Not tried yet: Google Forms, Facebook, TikTok, single Instagram posts.
- **Files and areas:** `lib/links/`, `server/links/`, `components/link-preview-card.tsx` (it takes the picture's address from whoever uses it), `workers/messages/src/link-reader.ts`, `app/api/messages/google-file/`; the `links` part in the contract, the Worker and the screens.
