# HQ's data model: Data and API: #734 Start a new term (switch `start-a-term`)

Part of [HQ's data model](../../../data-model.md).

#### #734 Start a new term (switch `start-a-term`)

`docs/adr/0021-starting-a-term-automatically.md` records why it works this way.

- **Tables read:** `terms`, `members`, `member_account_types`, `account_types`, `position_holders`, `positions`, `position_transitions`, `roles`, `grants`, `groups`, `requirement_terms`, `requirement_targets`, `feature_switch`.
- **Tables added:**
  - `term_starts`: what HQ does about a term. `term_id` primary key → terms, cascade; `settled_at` (when it was decided; null while it has only been reviewed by someone testing the feature); `left_alone_because` ('under-way', 'chosen', 'began-while-off', 'first', 'source-deleted'; null for one HQ carries over); `from_term_id` → terms, set null; `reviewed_at`, `reviewed_by_member_id`, `reviewed_from_term_id` (the term it would have copied then, so the page can say it has changed) → terms, set null; `requirements_carried_at`, `requirements_carried_by_member_id`; `carried_at`, `carried_by_member_id` (null when HQ did it the night before), `carried_because` ('night-before', 'made-current', 'created', 'dates-changed'); `statuses_at_start` (how many had each status as it started, since they change later). HQ never touches a term with no row, or one that isn't settled.
  - `term_start_choices`: `term_id` → term_starts, cascade; exactly one of (`position_id` with `member_id`), `grant_id` (last term's) or `requirement_id`, each cascade; `carry`; `started_ticked`; unique per term and target. Before the term starts it holds every checkbox the officer could change, as it stood when they saved, so someone left out stays out if their status changes later. Someone ticked who has left or graduated since is still left out, and anything added after the review uses its starting tick. Starting the term replaces them with what was decided then, and they're the record of it. Deleting an account clears what was chosen about that person for terms that haven't started.
- **Server functions:** in `server/term-start.ts`, none callable from a page.
  - `afterTermChange`, called by `terms.create`, `terms.update` and `terms.change-dates`: times the term's job, or starts it when it's due.
  - `termsAtSwitchOn` and `settleTermsAtSwitchOn`, for `feature-switches.change` as the switch goes on for everyone: what happens to each term there already, shown first with its choices, then settled for good.
  - `carryStatusChanges`, called wherever a status is recorded (`recordStatuses`, `insertMember`, the people import): a change in a term also reaches the next one, once that has started from it and until its first day.
  - `terms.review-start` (`server/actions/term-start.ts`), needing Change chapter settings, and for each part the permission that part needs: saves the choices. It's refused when someone saved since the page was opened, when the term has started, or when it would carry over a different term than the page listed.
  - `statusesNotCarried`, for `members.restore`: the last status of someone who was out of the chapter when the term started.
- **Asked before saving:** `terms.create` and `terms.change-dates` take `starts`. A save that would start the term is refused without it, and nothing is saved, because a start can't be undone.
- **Jobs:** `term-start`, one a term, at 11:45 pm chapter time the night before. A daily task starts any term that was missed.
- **Notifications** (kinds `term-review-due`, `term-started-unreviewed`, `requirements-start-due` and `no-next-term`, all in the settings row `new-term`), only while the switch is on for everyone, to whoever has Change chapter settings that day. A second daily task (`server/term-notices.ts`) sends the reminders: 14 and 3 days before a term nobody has reviewed, and 30 and 7 days before the last term ends. A missed day sends one reminder, for the days left. The same task asks whoever has Change term dates for the day a term's requirements start: 14 and 3 days before its first day, then once a week while it runs, until it's chosen. The start itself sends the third kind, also to whoever has the permission from the term's first day, but not to someone who started it themselves.
- **Audit:** `terms.start`, `requirements.carry-over`, `positions.carry-over` and `grants.carry-over`, all by HQ.
