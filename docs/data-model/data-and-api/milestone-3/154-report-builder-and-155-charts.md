# HQ's data model: Data and API: #154 Report builder and #155 Charts (switch `report-builder`)

Part of [HQ's data model](../../../data-model.md).

#### #154 Report builder and #155 Charts (switch `report-builder`)

- **Tables read:** each subject's tables: `members` and `profile_answers`, `credits`, `events`, `event_attendance_decisions`, the member balance tables.
- **Tables added:** `saved_reports`: `id`; `member_id` → members cascade (owner); `name` text not null; `subject` text check in ('members', 'credit', 'events', 'attendance', 'money'); `term` text not null default 'current' ('current', 'all', or a term id); `columns` jsonb not null; `filters` jsonb not null; `view` text not null default 'table' check in ('table', 'bar', 'line'); `chart` jsonb (the "shows" and "for each" columns); `shared` boolean not null default false; `created_at`, `updated_at`. A report is its saver's until they share it; a shared one shows to everyone with view-reports.
- **Server functions:** `reports.save({ id?, name, subject, term, columns, filters, view, chart?, shared })`, `reports.rename({ reportId, name })`, `reports.delete({ reportId })` · view-reports, and in run changing, renaming or deleting a saved report needs its saver or an admin (anyone else saves a copy); `reports.download-custom({ reportId? , definition })` · download-csvs.
- **Queries:** `REPORT_COLUMNS` in `server/report-builder.ts`: per subject, each column's label, type and the permission it needs (private profile fields, dues-change notes only for money officers); `runReport(db, access, definition)` refuses a column the officer can't see, and leaves those columns out of a report someone else shared; the attendance subject marks each member as #152 does. `listSavedReports(db, access)`: the officer's own and every shared one.
- **Routes:** `/reports/custom`, `/reports/new`, `/reports/[id]`.
