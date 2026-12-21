# HQ's data model: Data and API: #100 Officers' task table (switch `tasks`)

Part of [HQ's data model](../../../data-model.md).

#### #100 Officers' task table (switch `tasks`)

- **Tables read:** `tasks`, `task_audiences`, `task_completions`, `task_submissions`, `members`.
- **Tables added:** none.
- **Server functions:** `tasks.download({ taskId, filter })` · download-csvs, and create-tasks in run → `{ fileName, csv }`.
- **Queries:** `whosDone(db, task)` (exists) gains each member's state: done, waiting for approval (a submitted form, #147), overdue or not yet due.
- **Routes:** `/tasks/[id]/members` (exists) with the Overdue filter and "Download CSV".
