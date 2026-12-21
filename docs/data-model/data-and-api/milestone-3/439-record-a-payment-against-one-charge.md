# HQ's data model: Data and API: #439 Record a payment against one charge (switch `dues`)

Part of [HQ's data model](../../../data-model.md).

#### #439 Record a payment against one charge (switch `dues`)

Each payment is for one charge: a term's dues, one fee or one late fee (Kingsley, 2026-12-17). Several payments on one charge are fine. Payments recorded before this have no charge. Two pull requests: recording with a charge, then the contract migration.

- **Tables read:** `dues_terms`, `dues_amounts`, `member_dues`, `fees`, `member_fees`, `late_fees`, `dues_payments`.
- **Tables added:** none. The schema pull request adds `dues_payments.dues_term_id`, `fee_id` and `late_fee_term_id`, at most one set, with no charge on the payments already recorded.
- **Server functions** (`dues.ts`, permission manage-dues-and-fees):
  - `dues.record-payment({ id?, memberId, charge: { kind: 'dues', termId } | { kind: 'fee', feeId } | { kind: 'late-fee', termId }, amount, paidOn, note })` → sets the charge's column; refuses more than is left on that charge.
  - `dues.edit-payment` keeps the payment's charge and refuses more than is left on it.
  - `dues.remove-fee`, `dues.change` and removing a late fee refuse a charge that payments are for, with the message `refuseCredit` gives today ("... has paid ... toward these. Remove a payment first."), so the foreign key never throws.
- **Queries:** `loadAccounts` (`server/dues.ts`) counts each payment toward its own charge, then spreads payments without a charge oldest-first over what's left, as today. `Payment` gains its charge's kind, id and name, so the member's history says what each payment was for. The dues task (#126) and late fees (#127) read the term's dues through it, so a payment for a fee never leaves dues short.
- **Contract migration**, the ticket's second pull request: once the first has deployed, and before the Stage 4 squash, one migration splits each payment without a charge along the same oldest-first order into one row per charge it covers (the first keeps the payment's id; each copies `paid_on`, `note`, `recorded_by_member_id` and `recorded_at`), then changes the check to `num_nonnulls(dues_term_id, fee_id, late_fee_term_id) = 1`; `loadAccounts` drops the spreading in the same pull request. `refuseCredit` keeps what's paid at or under what's owed, but changing a member's account type isn't refused yet, so two cases are possible. Money past everything a member owed goes on their last charge in that order, so their balance doesn't change. A member who was never charged anything has nowhere to put an older payment, so it keeps no charge: the new check is added `NOT VALID` and validated only when no such payment is left, and every payment saved from then on names one charge. Splitting along today's order keeps every balance and every charge's paid amount as members see them now. Its test records payments without a charge, migrates, and checks each charge's paid amount matches what `loadAccounts` showed before.
- **Routes:** `/money/members/[id]` and the Record payment dialog (`app/(app)/(shell)/money/dialogs.tsx`), which asks what the payment is for.
