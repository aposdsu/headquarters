# HQ's data model: Data and API: #658 Emoji picker, and any emoji as a reaction (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #658 Emoji picker, and any emoji as a reaction (switch `messages`)

- **HQ tables:** none.
- **New package:** `frimousse` (MIT, no dependencies).
- **Copied, not installed:** `en/data.json` and `en/messages.json` from `emojibase-data` (MIT), in `public/emoji/{version}/en/` with their licence. About 95 KB sent compressed.
- **Kept in the browser:** emoji used lately and skin tone in `localStorage`, cleared on signing out.
- **Files and areas:** `app/(app)/(shell)/messages/`, `public/emoji/`.
