import { money } from "./money.ts";

// How the store writes prices, sizes and an order's status, the same on the
// server and in the browser.

export type OrderStatus = "not-paid" | "paid" | "picked-up";

export const STATUS_LABEL: Record<OrderStatus, string> = {
  "not-paid": "Not paid",
  paid: "Paid",
  "picked-up": "Picked up",
};

export const STATUS_VARIANT = {
  "not-paid": "attention",
  paid: "success",
  "picked-up": "done",
} as const satisfies Record<OrderStatus, string>;

/** "$35.00", or "$35.00 – $40.00" when the sizes' prices differ. */
export function priceRange(sizes: readonly { priceCents: number }[]): string {
  const prices = sizes.map((s) => s.priceCents);
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  return low === high ? money(low) : `${money(low)} – ${money(high)}`;
}

/** "Hoodie, M", or just "Sticker" for an item with one size only. */
export function itemAndSize(itemName: string, size: string): string {
  return size ? `${itemName}, ${size}` : itemName;
}
