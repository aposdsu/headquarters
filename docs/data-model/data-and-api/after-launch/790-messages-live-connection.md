# HQ's data model: Data and API: #790 The live connection: Messages works between two people (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #790 The live connection: Messages works between two people (switch `messages`)

- **Tables read:** none.
- **Routes:** `POST /api/messages/token` (built).
- **Kept in the browser:** drafts and waiting messages in `sessionStorage`, with whose they are and, once signed out, for 30 minutes at most, as `lib/kept-forms.ts` does for forms. The box has `data-never-kept`, so that code doesn't keep a second copy. The pass stays in memory.
- **Signing out:** `signOut` (`app/(app)/_shell/sign-out.tsx`) already calls `forgetMember` in `lib/leave.ts`, which clears what was typed and tells the other tabs (`onSignOutElsewhere`). Messages joins those two: its drafts are cleared there, and each tab closes its connection.
- **End-to-end tests** start `wrangler dev` beside HQ, only when messages code changed.
- **Files and areas:** `lib/messages/client.ts`, `lib/messages/drafts.ts`, `lib/leave.ts`, `playwright.config.ts`, `scripts/e2e-local.ts`.
