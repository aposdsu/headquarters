# HQ's data model: Data and API: #152 Report: attendance across events (switch `reports`)

Part of [HQ's data model](../../../data-model.md).

#### #152 Report: attendance across events (switch `reports`)

- **Tables read:** `events`, `event_sign_ups`, `event_attendance_decisions`, `requirements`, `members`.
- **Tables added:** none.
- **Server functions:** `reports.download-attendance({ from, to, requirementId? })` · download-csvs, view-reports in run.
- **Queries:** `attendanceReport(db, access, { from, to, requirementId? })` in `server/reports.ts`: members against closed events in the range, each present (decision approved), excused (decision excused), absent (signed up, not cancelled, and neither) or blank (never signed up, or cancelled their sign-up).
- **Routes:** `/reports/attendance`.
