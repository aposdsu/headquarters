# HQ's data model: Data and API: #734 Start a new term (switch `start-a-term`)

Part of [HQ's data model](../../../data-model.md).

#### #734 Start a new term (switch `start-a-term`)

`docs/adr/0021-starting-a-term-automatically.md` records why it works this way.

- **Tables read:** `terms`, `members`, `member_account_types`, `account_types`, `position_holders`, `positions`, `position_transitions`, `roles`, `grants`, `groups`, `requirement_terms`, `requirement_targets`, `feature_switch`.
- **Tables added:**
  - `term_starts`: what HQ does about a term. `term_id` primary key → terms, cascade; `settled_at` (when it was decided; null while it has only been reviewed by someone testing the feature); `left_alone_because` ('under-way', 'chosen', 'began-while-off', 'first'; null for one HQ carries over); `from_term_id` → terms, set null; `reviewed_at`, `reviewed_by_member_id`; `requirements_carried_at`, `requirements_carried_by_member_id`; `carried_at`, `carried_by_member_id` (null when HQ did it the night before), `carried_because` ('night-before', 'made-current', 'created', 'dates-changed'). HQ never touches a term with no row, or one that isn't settled.
  - `term_start_choices`: `term_id` → term_starts, cascade; exactly one of (`position_id` with `member_id`), `grant_id` (last term's) or `requirement_id`, each cascade; `carry`; unique per term and target. Before the term starts it holds only what differs from the starting ticks, so anything added after a review uses its starting tick. Starting the term writes the rest, and then it's the record of what was carried and left out.
- **Server functions:** in `server/term-start.ts`, none callable from a page.
  - `afterTermChange`, called by `terms.create`, `terms.update` and `terms.change-dates`: times the term's job, or starts it when it's due.
  - `termsAtSwitchOn` and `settleTermsAtSwitchOn`, for `feature-switches.change` as the switch goes on for everyone: what happens to each term there already, shown first with its choices, then settled for good.
  - `carryStatusChanges`, called wherever a status is recorded (`recordStatuses`, `insertMember`, the people import): a change in a term also reaches the next one, once that has started from it and until its first day.
  - `statusesNotCarried`, for `members.restore`: the last status of someone who was out of the chapter when the term started.
- **Jobs:** `term-start`, one a term, at 11:45 pm chapter time the night before. A daily task starts any term that was missed.
- **Audit:** `terms.start`, `requirements.carry-over`, `positions.carry-over` and `grants.carry-over`, all by HQ.
