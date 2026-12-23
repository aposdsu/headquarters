# HQ's data model: Data and API: #614 Delete messages after 12 months and with an account, and the daily check (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #614 Delete messages after 12 months and with an account, and the daily check (switch `messages`)

- **Tables written:** `chats.emptied_at`, chats deleted, `push_subscriptions` (gone devices deleted).
- **Table in the object:** `erased_members`.
- **Jobs:** `messages-account-deleted` (one row for each account), `messages-check` in the 6:00 am sweep.
- **Signed calls:** `DELETE /v1/members/{id}`, `DELETE /v1/chats/{id}`, `POST /v1/versions` (built), `GET /v1/files/total` (from the bucket's own list).
- **Left alone:** `message_reports` keep their copy for their own 12 months.
- **Files and areas:** `server/jobs/work/messages-check.ts`, `server/jobs/work/messages-account-deleted.ts`, `server/messages/retention.ts`, `server/messages/access.ts` (`accountDeleted`); the `retention` part in the Worker.
