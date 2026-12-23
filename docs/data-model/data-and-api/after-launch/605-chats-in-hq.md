# HQ's data model: Data and API: #605 HQ's side of messages: who's in a chat, the switch and signing in (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #605 HQ's side of messages: who's in a chat, the switch and signing in (switch `messages`)

- **Tables added:** `chats`, `chat_members`, with every column in [Messages](../../messages.md#tables-in-hq), so later tickets don't change them. **Sequence:** `messages_member_version`.
- **Tables read:** `members`, `accounts`, `push_subscriptions`, `notification_choices`, `member_preferences`, the feature switch tables.
- **Server function:** `messages.start-chat({ id, memberIds, name? })` · any-member, feature `messages`, no audit entry. Refusals: `cant-get-messages`, `you-blocked-them`, `too-many-started`, `group-full`, `sending-off`. Answers with the chat, and whether it was already there.
- **Shared functions:** `chatPeople` (the one place a chat's people change), `groupLimit` (reads `messages:group-limit`; no row is everyone, 500 at most).
- **Changed code, ending sessions:** `endSessions(tx, accountId, { sessionId?, token?, device? })` in `server/sessions.ts` deletes the sessions but the kept browser's, stops push on those devices (`forgetDevices`) and queues `messages-access`. It replaces every `delete(sessions)` there is: `server/members/removal.ts`, `server/actions/members.ts` (a forced reset), `server/actions/email-change.ts`, `clearTwoStep` in `server/actions/two-step.ts`, `endPasswordOnlySessions` in `server/system-admin.ts`, and `server/recovery.ts` (its login has no member, so nothing is queued). Better Auth deletes them itself in two places, so `onPasswordReset` and `endSessionsAfterPasswordChange` call it too. The switch's own save queues it for whoever lost it.
- `members.restore` opens the one-to-ones again.
- **Jobs:** `messages-chat` (one chat's whole state, with the lines of that change; key: chat and version), `messages-settings` (when the app's name changes and in the daily sweep; production only), `messages-access` (40 members a call), `messages-member` (takes the next number, reads one member's state, sends both). Everything that adds, moves or deletes a `push_subscriptions` row, and saving the preference or a notification choice, queues `messages-member`.
- **Routes:** `POST /api/messages/token` (401 `not-signed-in` when nobody is), `GET /api/messages/people` (id, name, photo, position or account type of everyone with the switch; `private, max-age=3600`).
- **Audit log kind** `messages`, "Messages", with the prefixes `chapter-chats.`, `message-reports.` and `message-settings.`, so later tickets add none.
- HQ's calls send a `User-Agent` of their own: `workers.dev` refuses some libraries' default one.
- **Files and areas:** `server/db/schema.ts` (new tables only), `server/messages/`, `server/actions/messages.ts`, `server/jobs/work/messages.ts`, `server/sessions.ts` and the files it takes over from, `server/audit-kinds.ts`, `server/csp.ts`, `app/api/messages/`.
