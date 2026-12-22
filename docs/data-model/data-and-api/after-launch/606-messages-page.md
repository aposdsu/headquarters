# HQ's data model: Data and API: #606 The Messages page: read and write one to one (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #606 The Messages page: read and write one to one (switch `messages`)

- **Tables read:** none for messages themselves. `GET /api/messages/people` once per tab for names.
- **Server functions:** `messages.start-conversation` (built).
- **Routes:** `/messages`, `/messages/{conversation}`.
- **Kept in the browser:** drafts and unsent messages in `sessionStorage`, with whose they are and, once signed out, for 30 minutes at most, as `lib/kept-forms.ts` does for forms. The box has `data-never-kept`, so that code doesn't keep a second copy.
- **Signing out:** `useSignOut` (`app/(app)/_shell/account-menu.tsx`) clears them and tells the other tabs over a `BroadcastChannel`.
- **Files and areas:** `app/(app)/(shell)/messages/`, `lib/messages/client.ts`, `server/menu-entries/messages.ts`, `server/menu.ts` (the whole top group is phone tabs, five at most; it was Home and three) and the Menu settings page that marks them, the shell's tab bar and rail (they already show the whole top group, so they only need the count), the member profile's header.
- **An acceptance test changes:** `tests/acceptance/chapter-settings.spec.ts` checks the Menu settings page's old sentence and exactly 3 "Phone tab" lines. The test author changes it, with the reason in the PR.
