# HQ's data model: Money

Part of [HQ's data model](../data-model.md).

## 5. Money

What members owe and pay. Every amount is whole cents. See [three books, one balance](shared-pieces.md#c-money-three-books-one-balance).

```mermaid
erDiagram
    terms ||--o| dues_terms : ""
    dues_terms ||--o{ dues_amounts : ""
    account_types ||--o{ dues_amounts : ""
    members ||--o{ member_dues : ""
    terms ||--o{ member_dues : ""
    terms ||--o{ fees : "added in"
    fees ||--o{ member_fees : ""
    members ||--o{ member_fees : ""
    members ||--o{ dues_payments : ""
    members ||--o{ ledger_entries : "recorded"
```

### Tables

**`dues_terms`**: a term's dues: `due_on`, and `set_at` (the date a member's history shows the charge). Primary key `term_id`.

**`dues_amounts`**: what each member of an account type owes for a term's dues. Primary key (`term_id`, `account_type_id`), `cents` >= 0 (the schema pull request relaxes today's > 0). A type with no row takes the amount of the type it builds on, like required amounts; a row of 0 means it still has dues, at $0; a type with no row and nothing to build on has no dues.

**`member_dues`**: a **Dues change**: one member's own dues for a term, with a `note` only money officers see. Primary key (`member_id`, `term_id`), `cents` ≥ 0, `changed_by_member_id`, `changed_at`. Putting them back deletes it; the audit log keeps each change.

**`fees`**: a one-off fee. Id is the form's key; `term_id` (the term it was added in), `name`, `due_on` (null: due at once). Delete: hard, when its last member is removed.

**`member_fees`**: a member who owes a fee, and how much. Primary key (`fee_id`, `member_id`), `cents` > 0.

**`dues_payments`**: a payment the Treasurer recorded, made outside HQ. Id is the form's key; `member_id`, `cents` > 0, `paid_on`, `note` (the member sees it), `recorded_by_member_id`; the one charge it's for: `dues_term_id` (that term's dues, → `dues_terms`), `fee_id` (a fee the member owes, (`fee_id`, `member_id`) → `member_fees`) or `late_fee_term_id` (their late fee, (`member_id`, `late_fee_term_id`) → `late_fees`). At most one is set until the contract migration in [#439](data-and-api/milestone-3/439-record-a-payment-against-one-charge.md#439-record-a-payment-against-one-charge-switch-dues) splits the older payments, then exactly one. The charge can't be removed while a payment is for it. Delete: hard (`dues.remove-payment`).

**`ledger_entries`**: the chapter's own money in and out, apart from what members owe. `direction` ('in' | 'out'), `cents` > 0, `entered_on`, `category` (free text; HQ starts with a list in `server/ledger.ts`), `note`, `recorded_by_member_id` (set null), `recorded_at`; index on `entered_on`. Delete: hard.

### Actions

- **dues** (`dues.ts`, feature `dues`, permission manage-dues-and-fees): `dues.set`, `dues.record-payment`, `dues.edit-payment`, `dues.remove-payment`, `dues.add-fee`, `dues.edit-fee`, `dues.remove-fee`, `dues.change`, `dues.put-back`. Landing: `dues.set-late-fees` (#127).
- **ledger** (`ledger.ts`, feature `ledger`, permission manage-the-ledger): `ledger.add-entry`, `ledger.edit-entry`, `ledger.delete-entry`, `ledger.download`.
