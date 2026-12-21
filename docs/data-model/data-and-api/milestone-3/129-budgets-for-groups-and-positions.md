# HQ's data model: Data and API: #129 Budgets for groups and positions (switch `ledger`)

Part of [HQ's data model](../../../data-model.md).

#### #129 Budgets for groups and positions (switch `ledger`)

- **Tables read:** `ledger_entries`, `groups`, `positions`, `position_holders`, `grants`, `chapter_settings` (`chairRoleId`).
- **Tables added:**
  - `budgets`: `id`; `term_id` → terms; `group_id` → groups, `position_id` → positions, check `num_nonnulls(group_id, position_id) = 1`; unique (`term_id`, `group_id`) and (`term_id`, `position_id`); `name` text not null; `cents` integer check > 0; `holders_can_see` boolean default true ("The committee's chair" for a group's budget, "Whoever holds" the position for a position's); `exec_board_can_see` boolean default false; `created_by_member_id` → members set null; `created_at`. The unique (`term_id`, `group_id`) also serves reads by term, so there's no separate index on `term_id`.
  - `budget_audiences`: "People and groups" (`budget_id` → budgets cascade; one of `group_id`, `member_id`).
  - `ledger_entries.budget_id` → budgets, `on delete restrict`, null; index on `budget_id`.
- **Server functions** (`budgets.ts`):
  - `budgets.create({ id?, termId, groupId? | positionId?, name, cents, holdersCanSee?, execBoardCanSee?, people? })` · manage-the-ledger → inserts with "holders can see" ticked unless told otherwise, with who can see it saved in the same transaction.
  - `budgets.update({ budgetId, name, cents })`, `budgets.delete({ budgetId })` (its ledger entries stay, with no budget) · manage-the-ledger.
  - `budgets.set-audience({ budgetId, holdersCanSee, execBoardCanSee, people })` · manage-the-ledger, or the President in run.
  - `budgetAccessChanges(db, { treasurerPositionId, presidentPositionId })` → who would stop and start seeing every budget this term under those positions, leaving out anyone with manage-the-ledger. The President is the chapter setting `presidentPositionId`.
  - `ledger.add-entry` and `ledger.edit-entry` accept `budgetId` (direction 'out' only).
- **Queries:** `listBudgets(db, access, termId)` with spent, left and over; budgets the member isn't reached by aren't returned unless they're the Treasurer, the President or manage-the-ledger. A group budget's chair is whoever holds, in the budget's term, a position in that group with a `grants` row that term for the Chair role (`grants.position_id`, `grants.role_id`, `grants.term_id`). The Chair role is found by the chapter setting key `chairRoleId`, since admins can rename or delete roles; with no `chairRoleId`, or its role deleted, a group budget has no chair.
- **Waits on:** #417, which makes setup create the starter Chair role and write `chairRoleId`, and adds both once to a chapter that's already set up.
- **Routes:** `/money/budgets`, `/money/budgets/[id]`.
