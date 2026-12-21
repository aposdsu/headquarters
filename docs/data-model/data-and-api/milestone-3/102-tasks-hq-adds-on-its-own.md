# HQ's data model: Data and API: #102 Tasks HQ adds on its own (switch `tasks`)

Part of [HQ's data model](../../../data-model.md).

#### #102 Tasks HQ adds on its own (switch `tasks`)

- **Tables read:** `events` (`closed_at`, `closed_by_member_id`), `chapter_settings`, `event_check_ins`, `event_attendance` (`updated_at`), `event_attendance_decisions` (`decided_at`, `decided_by_member_id`), `event_chairs`, `tasks`.
- **Tables added:** chapter setting key `closeTaskTo` ('organiser-and-chairs', the default, or 'everyone-who-can-close'). The tasks are worked out when read, from columns the schema pull request adds.
- **Server functions:** `chapter-settings.change` accepts `closeTaskTo` · change-chapter-settings.
- **Queries:** `listOwnTasks` (`server/tasks.ts`) adds "Submit attendance for {event}" (the member is on the event's list, didn't check in, the event ended, no attendance submitted, not closed: the same members the event page offers Submit attendance to, so never anyone who `canCloseEvent`, who records themselves while closing) and "Close {event}" (from the day after the event: it's waiting to close and the member is its organiser or a chair, or anyone who `canCloseEvent` when `closeTaskTo` is 'everyone-who-can-close'). Each ticks itself off and shows under Done with when and who: Submit attendance once the member's `event_attendance` row exists (its `updated_at`, by them), Close once `events.closed_at` is set (by `closed_by_member_id`). There's no approve task: the Closing queue (#101) and the `event-to-approve` notification (#133) reach whoever can approve. A Submit attendance task whose attendance was decided first ticks itself off the same way, from the member's `event_attendance_decisions` row ("Done ..., when Priya Raman decided it": its `decided_at`, by `decided_by_member_id`).
- **Jobs:** `attendance-task-notice`, a `scheduled_job` at each event's end (at once for one already ended), made when an event is created, its time changes or someone is put on its list. It sends the "New task" notice (kind task-added) to the members who have the Submit attendance task. No prompt to close the event: #133 owns that.
- **Routes:** `/tasks`, home's My tasks; `closeTaskTo` on `/settings/chapter/events`.
