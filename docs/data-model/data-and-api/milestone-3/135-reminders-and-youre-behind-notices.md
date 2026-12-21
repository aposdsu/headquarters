# HQ's data model: Data and API: #135 Reminders and "you're behind" notices (switch `notifications`)

Part of [HQ's data model](../../../data-model.md).

#### #135 Reminders and "you're behind" notices (switch `notifications`)

- **Tables read:** `events`, `event_sign_ups`, `tasks`, `task_completions`, `credits`, `requirement_targets`, `notifications`.
- **Tables added:** chapter setting key `behindEmailDays` (14). The schema pull request adds `events.reminder` (Kingsley, 2026-12-17): text not null default 'evening-before', check in ('none', 'evening-before', '24-hours-before', '2-hours-before'). Each reminder's `scheduled_job` key (`event-reminder:<eventId>`, `task-due:<taskId>`, `task-overdue:<taskId>`) and `notifications.key` (with the member id) make retries send once.
- **Server functions:** `chapter-settings.change` accepts `behindEmailDays` · change-chapter-settings. `events.create` and `events.update` accept `reminder` · as today; each makes, re-times or deletes the event's reminder job when `starts_at` or `reminder` changes. 'none' has no job, and a reminder whose time has passed when it's set isn't sent.
- **Jobs:** event reminders at the time `events.reminder` gives: 'evening-before' is 6 PM in the chapter's time zone the day before, or 2 hours before for an event that starts less than 24 hours after its `created_at`; '24-hours-before' and '2-hours-before' are exact. They go to the members signed up, under a new kind `event-reminder` in `server/notifications/kinds.ts` (its label and wording come from the Designer Agent: `DESIGN.md` has none yet); tasks 3 days before the due date and the day after it, to members not done; the daily sweep sends falling-behind as one weekly summary per member listing every requirement they're behind on (never in the first 3 weeks of term; `notifications.key = behind-week:<termId>:<memberId>:<week start>`), and the "You're behind" email `behindEmailDays` days before the term ends, once per member per term (`notifications.key = behind-email:<termId>:<memberId>`).
- **Routes:** none.
