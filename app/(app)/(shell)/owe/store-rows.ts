import { itemAndSize } from "@/lib/store";
import type { StoreOrder } from "@/server/store";
import type { OwedRow } from "../money/parts";

/**
 * Store orders not paid, as To pay rows. The member's own link to each
 * order's page, saying how to pay. A money officer's say "Not paid", and
 * link to the store's Orders tab only for someone who runs the store.
 */
export function storeOrderRows(
  orders: StoreOrder[],
  view:
    { member: true; venmo: boolean } | { member: false; runsStore: boolean },
): OwedRow[] {
  return orders.map((o) => ({
    key: `store-${o.id}`,
    title: itemAndSize(o.itemName, o.size),
    meta: view.member
      ? `Store order ${o.number} · ${view.venmo ? "Pay on Venmo" : "Pay the Treasurer"}`
      : `Store order ${o.number} · Not paid`,
    amountCents: o.totalCents,
    href: view.member
      ? `/store/orders/${o.id}`
      : view.runsStore
        ? `/store?tab=orders&order=${o.id}`
        : undefined,
  }));
}
