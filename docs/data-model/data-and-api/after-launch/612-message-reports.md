# HQ's data model: Data and API: #612 Reporting a message or a group, and Message reports (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #612 Reporting a message or a group, and Message reports (switch `messages`)

- **Tables added:** `message_reports`, `message_sending_off`, as in [Messages](../../messages.md#tables-in-hq).
- **Server functions:** `messages.report` · any-member, no audit entry. `message-reports.open`, `.close`, `.reopen`, `.remove-message`, `.turn-off-sending`, `.turn-on-sending` · checked in `run` with `isAdmin || onExecutiveBoard`, never on a report about themselves; one audit entry each. A report about a group is about whoever set its name, description or photo, so sending can be turned off for any of them, and none of them can open it. Turning sending off or on takes `{ reportId, memberId }`.
- **Reads** (`server/message-reports.ts`): `listReports` (the open and the closed ones), `reportedByMe` (the ids of the messages someone reported, for "Reported" in a chat). Who a report is about, and who may handle one, is `server/messages/reports.ts`.
- **Reporting again:** the same report, or the same message again by the same person, answers with the report there is.
- **Signed calls:** `POST /v1/chats/{id}/report` (`{ reportId, messageId or none, reporterId }` → the copy; its files are copied to `r/{reportId}/` from `due`), `POST /v1/chats/{id}/remove`, `POST /v1/reports/{id}/links`, `DELETE /v1/reports/{id}`, `GET /v1/reports` (which have copies, so the sweep deletes strays older than a day).
- **Jobs:** the daily sweep deletes reports made 12 months ago or more, and queues `messages-report-gone` for each, which calls `DELETE /v1/reports/{id}`.
- **Notifications:** kinds `message-reported` (push and email on; only for people who can open reports), `report-looked-at` and `sending-changed` (HQ only).
- **Changed code:** the audit log's page and download leave out entries whose record is a report about the person reading. Once a report is deleted nothing says who it was about, so its entries are left out for everyone; the rows stay.
- **Routes:** `/message-reports`, `/message-reports/{id}`.
- **Files and areas:** `server/db/schema.ts` (new tables), `server/actions/message-reports.ts`, `server/message-reports.ts`, `server/menu-entries/message-reports.ts`, `server/notifications/kinds.ts`, `server/audit-log.ts`, `app/(app)/(shell)/message-reports/`; the `reports` part in the contract, the Worker and the screens.
