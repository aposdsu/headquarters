# HQ's data model: Data and API: #131 Chapter store (switch `store`)

Part of [HQ's data model](../../../data-model.md).

#### #131 Chapter store (switch `store`)

Built on the paused branch `feat/131-chapter-store` (commit 35d93233 and after); the schema pull request takes its tables as they are, and the slice reuses the branch without its migration. Store orders stay out of `loadAccounts` and the ledger ([Money](../../shared-pieces.md#c-money-three-books-one-balance)).

- **Tables read:** `members`, `stored_files`, `chapter_settings`.
- **Tables added:**
  - `store_items`: `id` (the form's key); `name`; `description`; `photo_file_id` → stored_files set null; `hidden` boolean default false (shown only to whoever runs the store, and can't be ordered); `created_at`. An item with orders is hidden, never deleted.
  - `store_item_sizes`: `id`; `item_id` → store_items cascade; `size` text ('' for a one-size item); `price_cents` > 0; `position` smallint; unique (`item_id`, `size`).
  - `store_orders`: `id` (the form's key); `number` integer identity from 1001, unique (what the member writes in their payment's note); `member_id` → members cascade; `item_id` → store_items; `item_name`, `size`, `quantity` > 0 and `total_cents` > 0, copied when ordered so a later item change never changes an order; `status` 'not-paid', 'paid' or 'picked-up'; `ordered_at`, `paid_at`, `picked_up_at`. Indexes on `member_id` and `item_id`.
  - Chapter setting key `venmoAccount`.
- **Server functions** (`store.ts`, permission manage-the-store unless marked: a new `p("manage-the-store", "Manage the store", "Money", ["treasurer"])` in `server/permissions/list.ts`, no schema; Decisions needed, question 39): `store.create-item({ id, name, description?, photoFileId?, sizes })`, `store.update-item`, `store.delete-item` (refused once it has orders), `store.place-order({ id, itemId, size, quantity })` · any-member (at most 20), `store.mark-paid` (tells the member, kind `store-order` with the happening `store-order-paid`), `store.mark-not-paid`, `store.mark-picked-up`, `store.mark-not-picked-up` (one order or several), `store.set-venmo-account`.
- **Queries** (`server/store.ts`): the items a member sees (hidden ones only for manage-the-store), one item, one order (its member or manage-the-store), the orders list filtered by status, the member's own orders. `/owe` lists unpaid orders apart from dues.
- **Routes:** `/store`, `/store/new`, `/store/[id]`, `/store/[id]/edit`, `/store/orders/[id]`; the Venmo account on `/settings/chapter/money`.
