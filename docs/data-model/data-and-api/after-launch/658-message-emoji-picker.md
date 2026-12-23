# HQ's data model: Data and API: #658 Emoji picker, and any emoji as a reaction (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #658 Emoji picker, and any emoji as a reaction (switch `messages`)

- **HQ tables:** none.
- **New package:** `frimousse` (MIT, no dependencies, version 0.4.0 on 2026-12-22, works with React 19).
- **Copied, not installed:** the English list and names from `emojibase-data` (MIT), in `public/emoji/{version}/en/` with their licence. Check which version of the list the installed picker expects.
- **Kept in the browser:** the skin tone in `localStorage`, cleared on signing out.
- **Files and areas:** `package.json`, `public/emoji/`; the `emoji` part in the screens.
