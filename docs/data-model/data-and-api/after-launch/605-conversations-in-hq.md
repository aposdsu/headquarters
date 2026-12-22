# HQ's data model: Data and API: #605 HQ's side of messages: who's in a conversation, the switch and sign-in (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #605 HQ's side of messages: who's in a conversation, the switch and sign-in (switch `messages`)

- **Tables added:** `conversations` (`id`; `kind` direct | group; `name` text, 60 characters at most; `pair_key` text unique, both member ids in order, for one-to-ones; `started_by_member_id` → members set null; `version` integer; `emptied_at`; `created_at`; check: a direct one has a pair key and no name). `conversation_members` (primary key `conversation_id`, `member_id`; `joined_at`; `added_by_member_id`; `left_at`; index on `member_id`). Rows stay after someone leaves, so deleting an account can find every conversation they were in.
- **Tables read:** `members`, `accounts`, the feature switch tables.
- **Server functions:** `messages.start-conversation({ id, memberIds, name? })` · any-member, feature `messages`, no audit entry (it would show officers who talks to whom). Refusals: `cant-get-messages`, `you-blocked-them`, `too-many-started`, `group-full`, and `sending-off` from the reports ticket.
- **Sequence added:** `messages_member_version`.
- **Changed actions:** `members.remove`, `members.restore`, `members.delete-account`, password changes and resets, signing out everywhere, and the switch's own save each queue a `messages-access` job. `members.remove` and `members.restore` also raise the `version` of every conversation they change, in the same transaction.
- **Jobs:** `messages-conversation` (sends one conversation's whole state; key: conversation and version), `messages-access` (closes connections, 40 members a call, with the time access ended; then sends the changed conversations' states, 40 a step), `messages-member` (takes the next number from the sequence, reads one member's current state, sends both; key: member and that change's id, so no change is skipped. Later tickets add fields).
- **Routes:** `POST /api/messages/token` (reads the session with `disableCookieCache`); `GET /api/messages/people` (id, name, photo, position or account type of everyone with the switch; `private, max-age=3600`).
- **Files and areas:** `server/messages/`, `server/actions/messages.ts`, `server/features/entries/messages.ts`, `server/jobs/work/messages.ts`, `server/csp.ts`, `app/api/messages/`, `fixtures/app-lists-before.json`.
