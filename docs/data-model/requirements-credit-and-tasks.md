# HQ's data model: Requirements, credit and tasks

Part of [HQ's data model](../data-model.md).

## 2. Requirements, credit and tasks

What each member owes, their progress, and admin work they have to get done.

```mermaid
erDiagram
    requirements ||--o{ requirement_parts : has
    requirements ||--o{ requirement_terms : "set for"
    terms ||--o{ requirement_terms : ""
    requirement_terms ||--o{ requirement_targets : ""
    account_types ||--o{ requirement_targets : ""
    requirement_terms ||--o{ requirement_overrides : ""
    members ||--o{ requirement_overrides : ""
    requirement_terms ||--o{ credits : ""
    members ||--o{ credits : earns
    requirement_parts |o--o{ credits : "goes to"
    terms ||--o{ tasks : ""
    tasks ||--o{ task_audiences : "for"
    tasks ||--o{ task_completions : ""
    members ||--o{ task_completions : ""
```

### Tables

**`requirements`**: a rule members meet in each term it's set for, lasting across terms (`docs/adr/0017`). Owner: `server/actions/requirements.ts`. Key: `name`, `color` (one of eight), `kind` (hours, count, percentage, counter), `hand_credit_blocked`, `outside_cap` (null, or ≥ 0 and never for percentage). Delete: hard, cascading parts, terms, credit, targets, overrides and its calendar.

**`requirement_parts`**: named parts (Chapter, Campus, Community), in order. Delete: cascades; a credit's `part_id` becomes null.

**`requirement_terms`**: the terms a requirement is set for. Primary key (`requirement_id`, `term_id`). Credits, targets and overrides reference this pair, so none can exist for a term the requirement isn't set for.

**`credits`**: progress towards a requirement in a term, added up when read. Key: `requirement_id`/`term_id` (to `requirement_terms`, cascade), `member_id`, `part_id`, `amount` (≥ 0), `added_by_member_id`, `note`. Planned: `event_id` and `source` ([Credit from events](shared-pieces.md#d-credit-from-events)). Delete: hard (`credit.delete`).

**`requirement_targets`**: what members of an account type owe in a term ("required amount"). Primary key (`requirement_id`, `term_id`, `account_type_id`). A type with no row takes the type it builds on. A child overrides with a value, never by dropping the requirement (Kingsley, 2026-12-17): a row of 0 means the type still has it and owes 0, so its members show as Met. Hours and counts accept 0 today; a percentage accepts only 1 to 100, which #98 opens to 0.

**`requirement_overrides`**: one member's lowered amount for a requirement in a term, with the reason only officers see ("adjusted"). Primary key (`requirement_id`, `term_id`, `member_id`).

**`tasks`**: admin work members must get done by a date in a term. Owner: `server/actions/tasks.ts`. Key: `title`, `instructions`, `term_id`, `due_on`, `how` ('tick', 'dues', 'transition', 'form'), `created_by_member_id`. Closed is worked out when read: the later of `due_on` and the term's last day. Delete: hard, cascading.

**`task_audiences`**: who a task is for, one target per row, read as of the task's term (see [Audiences](shared-pieces.md#a-audiences-who-something-is-for)). An account type also reaches the types that build on it.

**`task_completions`**: a member's task is done. Primary key (`task_id`, `member_id`), `done_at`. Unticking deletes it. See [Is a task done](shared-pieces.md#e-is-a-task-done).

### Actions

- **requirements** (`requirements.ts`, feature `requirements`): `requirements.create`, `.update`, `.delete`, `.set-targets`, `.set-override`, `.remove-override` · set-requirements.
- **credit** (`credit.ts`, feature `requirements`): `credit.add`, `credit.delete` · add-credit-by-hand.
- **progress** (`progress.ts`, feature `requirements`): reads `viewMemberProgress`, `viewRequirementProgress` · any-member, checked in run.
- **tasks** (`tasks.ts`, feature `tasks`): `tasks.create`, `tasks.update`, `tasks.delete` · create-tasks; `tasks.mark-done`, `tasks.mark-not-done` · any-member (a task that's for them, not a hand-over's); reads `countAudience`, `viewManagedTasks`, `describeAudienceChange` · create-tasks, `viewOwnTasks` · any-member.
