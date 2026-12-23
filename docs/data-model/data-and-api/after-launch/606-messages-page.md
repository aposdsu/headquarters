# HQ's data model: Data and API: #606 The Messages page: the list, a chat and New message, on the stand-in service (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #606 The Messages page: the list, a chat and New message, on the stand-in service (switch `messages`)

- **Tables read:** none for messages. `GET /api/messages/people` for names, `member_preferences` for the Settings box.
- **Server functions:** `messages.start-chat`, `preferences.save`.
- **Routes:** `/messages`, `/messages/{chat}`; `/test/components/messages`, which exists only where test pages do.
- **Reuse, don't remake:** `components/member-picker.tsx`, `components/ui/` sheet, dialog, menu, toaster and avatar.
- **An acceptance test changes:** `tests/acceptance/chapter-settings.spec.ts` checks the Menu settings page's old sentence and exactly 3 "Phone tab" lines. It changes with this ticket, with the reason in the PR.
- **Files and areas:** `app/(app)/(shell)/messages/`, `app/test/components/messages/`, `server/menu-entries/messages.ts`, `server/menu.ts`, the shell's tab bar and rail, the member profile's header, Settings › Privacy.
