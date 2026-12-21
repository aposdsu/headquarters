# HQ's data model: Data and API: #134 Notifications about tasks and money (switch `notifications`)

Part of [HQ's data model](../../../data-model.md).

#### #134 Notifications about tasks and money (switch `notifications`)

- **Tables read:** `tasks`, `task_audiences`, `dues_terms`, `late_fees`, `notification_choices`.
- **Tables added:** none.
- **Server functions:** none new: `tasks.create` and audience changes notify the members added (kind task-added); late fees (#127) notify (kind late-fee).
- **Jobs:** a `scheduled_job` 7 days before each `dues_terms.due_on` (kind dues), made by `dues.set`, sent to members `loadAccounts` says still owe.
- **Routes:** none.
