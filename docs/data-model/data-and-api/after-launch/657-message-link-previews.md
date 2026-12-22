# HQ's data model: Data and API: #657 Link previews in messages (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #657 Link previews in messages (switch `messages`)

- **HQ tables:** none. `link_previews` and HQ's reader aren't used.
- **Worker:** `Conversation.messages` gains `preview` (JSON: address, site, title, description, picture's file id). The picture is a `files` row of kind `preview`, erased after 90 days. The message is checked again just before the card is saved, in the same step. `Inbox.counts` gains links read today. From the browser: `remove-preview`.
- **Rules shared with HQ's reader:** `server/links/address.ts` and `check.ts` hold today's; what both need moves to `lib/links/` with its tests.
- **Page reading:** `HTMLRewriter`, part of Workers. No package.
- **Files and areas:** `workers/messages/src/`, `lib/links/`, `components/link-preview-card.tsx` (reused; it takes the picture's address from whoever uses it, because today it always asks HQ's own `/api/link-preview/image`), `app/(app)/(shell)/messages/`.
