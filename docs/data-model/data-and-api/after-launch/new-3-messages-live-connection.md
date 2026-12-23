# HQ's data model: Data and API: #new-3 The live connection: Messages works between two people (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #new-3 The live connection: Messages works between two people (switch `messages`)

- **Tables read:** none.
- **Routes:** `POST /api/messages/token` (built).
- **Kept in the browser:** drafts and waiting messages in `sessionStorage`, with whose they are and, once signed out, for 30 minutes at most, as `lib/kept-forms.ts` does for forms. The box has `data-never-kept`, so that code doesn't keep a second copy. The pass stays in memory.
- **Signing out:** `useSignOut` (`app/(app)/_shell/account-menu.tsx`) clears them and tells other tabs over a `BroadcastChannel`.
- **End-to-end tests** start `wrangler dev` beside HQ, only when messages code changed.
- **Files and areas:** `lib/messages/client.ts`, `lib/messages/drafts.ts`, `app/(app)/_shell/account-menu.tsx`, `playwright.config.ts`, `scripts/e2e-local.ts`.
