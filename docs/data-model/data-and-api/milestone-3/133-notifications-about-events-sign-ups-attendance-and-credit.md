# HQ's data model: Data and API: #133 Notifications about events, sign-ups, attendance and credit (switch `notifications`)

Part of [HQ's data model](../../../data-model.md).

#### #133 Notifications about events, sign-ups, attendance and credit (switch `notifications`)

- **Tables read:** `events`, `event_sign_ups`, `event_chairs`, `credits`, `notification_choices`.
- **Tables added:** none.
- **Server functions:** none new: `events.update` (time or place changed), `events.cancel`, `events.delete` (#108), `events.close`, `events.approve-close`, `events.reopen` and `credit.add`/`credit.delete` call `sendNotification` with kinds event-moved, event-cancelled, event-deleted, attendance-approved, attendance-rejected, attendance-excused, credit-added, credit-removed and event-to-approve. Attendance and credit notifications go out when the close is approved: at `events.close` with `closeNeedsApproval` off, at `events.approve-close` with it on. event-to-approve goes to whoever `canApproveClose` (never the closer) when a close needs approval. The waiting-list and organiser-adds notifications (sign-up-confirmed) are #110's.
- **Outbox:** one row per cancellation (the existing cancellation email's, which now also makes each person's notification and skips the email for a member with notifications on who turned it off) and one per save that changes an event's time or place; each notifies everyone signed up, and a retry skips the people already emailed.
- **Jobs:** "waiting to close" (kind event-to-close) is a daily task in the sweep, not a `scheduled_job`: it reads the events that ended 1 day and 5 days ago (allowing 3 days for a missed sweep) and are neither closed nor cancelled, and tells whoever `canCloseEvent`, so a moved, closed or cancelled event needs nothing re-timed or deleted.
- **Routes:** none.
