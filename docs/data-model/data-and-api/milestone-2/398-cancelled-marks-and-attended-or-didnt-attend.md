# HQ's data model: Data and API: #398 Cancelled marks, and Attended or Didn't attend (switch `month-calendar`)

Part of [HQ's data model](../../../data-model.md).

#### #398 Cancelled marks, and Attended or Didn't attend (switch `month-calendar`)

- **Tables read:** `events`, `event_sign_ups`, `event_attendance_decisions`.
- **Tables added:** none.
- **Server functions:** none.
- **Queries:** the calendar views' event read (from #119) adds `cancelledAt`, and for the member's past sign-ups `attendance`: 'attended' (decision approved), 'excused' (decision excused), 'didnt-attend' (closed without either) or null (not closed, a close still waiting for its second approval included).
- **Routes:** `/events` views.
