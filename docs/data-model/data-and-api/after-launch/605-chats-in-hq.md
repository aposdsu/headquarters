# HQ's data model: Data and API: #605 HQ's side of messages: who's in a chat, the switch and signing in (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #605 HQ's side of messages: who's in a chat, the switch and signing in (switch `messages`)

- **Tables added:** `chats`, `chat_members`, with every column in [Messages](../../messages.md#tables-in-hq), so later tickets don't change them. **Sequence:** `messages_member_version`.
- **Tables read:** `members`, `accounts`, `push_subscriptions`, `notification_choices`, `member_preferences`, the feature switch tables.
- **Server function:** `messages.start-chat({ id, memberIds, name? })` · any-member, feature `messages`, no audit entry. Refusals: `cant-get-messages`, `you-blocked-them`, `too-many-started`, `group-full`, `sending-off`. Answers with the chat, and whether it was already there.
- **Shared functions:** `chatPeople` (the one place a chat's people change), `groupLimit` (reads `messages:group-limit`; no row is everyone, 500 at most).
- **Changed code:** everything that ends an account's sessions queues `messages-access` through one helper: `removeFromChapter`, `members.restore`, `members.delete-account`, `members.force-password-reset`, Better Auth's `onPasswordReset` and its hook after `/change-password`, `endPasswordOnlySessions`, and the switch's own save.
- **Jobs:** `messages-chat` (one chat's whole state; key: chat and version), `messages-access` (40 members a call), `messages-member` (takes the next number, reads one member's state, sends both). Everything that adds, moves or deletes a `push_subscriptions` row, and saving the preference or a notification choice, queues `messages-member`.
- **Routes:** `POST /api/messages/token` (401 `not-signed-in` when nobody is), `GET /api/messages/people` (id, name, photo, position or account type of everyone with the switch; `private, max-age=3600`).
- **Audit log kind** `messages`, "Messages", with the prefixes `chapter-chats.`, `message-reports.` and `message-settings.`, so later tickets add none.
- HQ's calls send a `User-Agent` of their own: `workers.dev` refuses some libraries' default one.
- **Files and areas:** `server/db/schema.ts` (new tables only), `server/messages/`, `server/actions/messages.ts`, `server/features/entries/messages.ts`, `server/jobs/work/messages.ts`, `server/preferences.ts`, `server/audit-kinds.ts`, `server/csp.ts`, `app/api/messages/`, `tests/acceptance/fixtures/app-lists-before.json` (the test author's).
