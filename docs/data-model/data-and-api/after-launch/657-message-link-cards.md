# HQ's data model: Data and API: #657 Link cards in messages (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #657 Link cards in messages (switch `messages`)

- **HQ tables:** none. `link_previews` isn't used.
- **Worker:** `LinkReader`, one object for each address, reads the page and answers `ChapterMessages`, which keeps it 10 minutes for that sender in `read_links`. `messages.card` holds the address, site, title, whether it's a video, and when it was taken off (it can come back for 5 minutes, then it's erased). The picture is a `files` row of kind `link`, looked for each day and erased once it's 90 days old.
- **Route:** `POST /api/messages/google-file` (any member with the switch → `{ private }`: whether a stranger opening the file is asked to sign in, and never its name), using `checkLinkOpens` (built).
- **From the browser:** `read-link` (`{ address }`), `remove-card`; `send` gains `card: true | false`.
- **Shared with HQ's reader:** what both need from `server/links/address.ts`, `check.ts` and `preview.ts` moves to `lib/links/` with its tests. The page is read with `HTMLRewriter`, part of Workers. The first 1 MB is read, because YouTube's title is about 830 KB in.
- **Pages checked on 2026-12-22:** Zoom, Google Meet, a shared and an unshared Google Doc, Google Maps, YouTube, an Instagram profile. Not tried yet: Google Forms, Facebook, TikTok, single Instagram posts.
- **Files and areas:** `lib/links/`, `server/links/`, `workers/messages/src/link-reader.ts`, `app/api/messages/google-file/`; the `links` part in the contract, the Worker and the screens, with its cards in `messages/link-cards/`. `components/link-preview-card.tsx` isn't used: a card in a chat has a design of its own.
