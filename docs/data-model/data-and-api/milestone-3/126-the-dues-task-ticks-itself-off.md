# HQ's data model: Data and API: #126 The dues task ticks itself off (switch `dues`)

Part of [HQ's data model](../../../data-model.md).

#### #126 The dues task ticks itself off (switch `dues`)

- **Tables read:** `dues_terms`, `dues_amounts`, `member_dues`, `fees`, `member_fees`, `late_fees`, `dues_payments`, `tasks`, `task_completions`.
- **Tables added:** `tasks.how` check adds 'dues'; `tasks.dues_term_id` → terms, null, unique (one dues task per term).
- **Server functions:** `dues.set` creates or updates the term's dues task (audience: the account types with a `dues_amounts` row; due on `dues_terms.due_on`). A helper `syncDuesTask(tx, memberId, termId)` in `server/tasks.ts` writes or deletes the member's `task_completions` row from `loadAccounts` while the task is open. Every action that changes what a member owes or has paid calls it for the members it touches, since payments recorded before [#439](439-record-a-payment-against-one-charge.md#439-record-a-payment-against-one-charge-switch-dues) still spread over the soonest-due charges until its contract migration: `dues.set`, `.record-payment`, `.edit-payment`, `.remove-payment`, `.add-fee`, `.edit-fee`, `.remove-fee`, `.change`, `.put-back`, and the late-fee job (#127).
- **Queries:** none new.
- **Routes:** none new.
