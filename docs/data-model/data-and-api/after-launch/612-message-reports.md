# HQ's data model: Data and API: #612 Reporting a message, and Message reports (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #612 Reporting a message, and Message reports (switch `messages`)

- **Tables added:** `message_reports` (`id` the form's key; `conversation_id` → conversations set null; `reporter_member_id`, `reported_member_id` → members; `reason` harassment | unsafe | spam | other; `note`; `messages` jsonb, the copy; `created_at` indexed; `closed_at`, `closed_by_member_id`, `closing_note`). `message_sending_off` (primary key `member_id` → members cascade; `turned_off_at`; `turned_off_by_member_id`; `report_id` set null).
- **Server functions:** `messages.report` · any-member, no audit entry. `message-reports.open`, `.close`, `.reopen`, `.turn-off-sending`, `.turn-on-sending` · checked in `run` with `isAdmin || onExecutiveBoard`, never on a report about themselves; one audit entry each, without message text. For opening, closing and reopening, the entry's record is the report and its words name nobody.
- **Signed call:** `POST /v1/conversations/{id}/report` (`{ reportId, messageId, reporterId }` → the copy, with each file's id, name, type and size). Its alarm then copies the files to `r/{reportId}/`, 20 at a time, tracked in `Conversation.report_copies`. `POST /v1/reports/{id}/links` (→ addresses for its files) and `DELETE /v1/reports/{id}`. `GET /v1/space` also lists the reports that have files, each with the time of its newest copy, because HQ may have no row to read it from.
- **Notifications:** category `messages`; kinds `message-reported` (push and email on; only for people who can open reports), `report-looked-at` and `sending-changed` (HQ only, no setting).
- **Changed code:** the audit log's page and download leave out entries whose record is a report about the person reading.
- **Jobs:** the daily sweep deletes old reports. Turning sending off or on queues `messages-member`, which sends whether the member may send.
- **Routes:** `/message-reports`, `/message-reports/{id}`.
