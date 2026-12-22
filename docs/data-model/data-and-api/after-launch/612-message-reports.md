# HQ's data model: Data and API: #612 Reporting a message, and Message reports (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #612 Reporting a message, and Message reports (switch `messages`)

- **Tables added:** `message_reports` (`id` the form's key; `conversation_id` → conversations set null; `reporter_member_id`, `reported_member_id` → members; `reason` harassment | unsafe | spam | other; `note`; `messages` jsonb, the copy; `created_at` indexed; `closed_at`, `closed_by_member_id`, `closing_note`). `message_sending_off` (primary key `member_id` → members cascade; `turned_off_at`; `turned_off_by_member_id`; `report_id` set null).
- **Server functions:** `messages.report` · any-member, no audit entry. `message-reports.open`, `.close`, `.reopen`, `.turn-off-sending`, `.turn-on-sending` · checked in `run` with `isAdmin || onExecutiveBoard`, never on a report about themselves; one audit entry each, without message text.
- **Signed call:** `POST /v1/conversations/{id}/report` (`{ messageId, reporterId }` → the copy).
- **Notifications:** category `messages`; kinds `message-reported` (push and email on; only for people who can open reports), `report-looked-at` and `sending-changed` (HQ only, no setting).
- **Jobs:** the daily sweep deletes old reports. `messages-member` sends whether the member may send.
- **Routes:** `/message-reports`, `/message-reports/{id}`.
