# HQ's data model: Data and API: #92 Transitions between terms (switch `transitions`)

Part of [HQ's data model](../../../data-model.md).

#### #92 Transitions between terms (switch `transitions`)

- **Tables read:** `positions`, `position_holders`, `terms`, `grants`, `tasks`, `task_completions`.
- **Tables added:** `position_transitions`: `id`; `position_id` → positions; `from_term_id`, `to_term_id` → terms; `task_id` → tasks cascade, unique; `completed_at` timestamptz; `completed_by_member_id` → members set null; unique (`position_id`, `to_term_id`). `tasks.how` check adds 'transition'. Added by this slice: `position_transition_steps` (`transition_id` → position_transitions cascade, `step`, `done_by_member_id` → members set null, `done_at`; primary key (`transition_id`, `step`)), since the hand-over task shows who did each account step and each side's tick-off, and when.
- **Server functions:**
  - Inside `groups.add-holders`, `groups.assign-positions`, `groups.remove-holder`, `members.set-positions` and removing someone from the chapter: next term's holders who don't hold the position this term, on a position with this term's holders, create the transition task (title "Hand over {position}"; audience: both terms' holders as member targets; due this term's last day, as `DESIGN.md` shows it) and the `position_transitions` row, once; later changes keep the audience in step, undo steps and ticks by someone no longer on their side, and an unfinished one goes when either side is left empty. Shared files' position accounts follow the positions the permission check gives, so they move with a finished transition too.
  - `transitions.mark-step({ transitionId, step, done })` · in run: an incoming holder, only for a position with an account, until the incoming side has ticked off.
  - `transitions.tick-off({ transitionId })` · in run: an outgoing holder, or an incoming holder once the account steps are done; someone holding it in both terms ticks off neither side. When one outgoing and one incoming holder have both ticked (or the incoming one, when nobody leaves), sets `completed_at` and marks the task done for everyone in it, in the same transaction. Takes the place of `tasks.mark-done` for a transition task, which refuses it, since it moves permissions (`lastAdminCheck`) and is behind its own switch.
  - `transitions.complete({ transitionId })` · in run: admins and the executive board → sets `completed_at`, the same way.
- **Queries:** the permission check (`server/permissions/check.ts`) reads completed transitions: from `completed_at`, the outgoing holders' grants through that position stop and the incoming holders' start, even before their term; a member holding it in both terms keeps it. Admins are untouched. The task page shows the position account's steps first when `positions.account_email` is set.
- **Routes:** `/tasks/[id]` (transition steps); the position page `/groups/[id]/positions/[positionId]` shows the transition.
