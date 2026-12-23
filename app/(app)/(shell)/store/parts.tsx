import { ChevronRight, ShoppingBag } from "lucide-react";
import Link from "next/link";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import {
  itemAndSize,
  priceRange,
  STATUS_LABEL,
  STATUS_VARIANT,
  type OrderStatus,
} from "@/lib/store";
import { cn } from "@/lib/utils";
import type { StoreItem, StoreOrder } from "@/server/store";

// The store's shared parts: an order's status label, the item tiles and the
// member's Your orders box.

export function OrderStatusLabel({ status }: { status: OrderStatus }) {
  return (
    <StatusLabel variant={STATUS_VARIANT[status]}>
      {STATUS_LABEL[status]}
    </StatusLabel>
  );
}

/** An item's photo filling a square, or the store's icon without one. */
export function ItemPhoto({
  url,
  className,
}: {
  url: string | null;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "relative flex aspect-square items-center justify-center overflow-hidden bg-canvas-subtle",
        className,
      )}
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- a signed R2 link, not a static asset
        <img src={url} alt="" className="size-full object-cover" />
      ) : (
        <ShoppingBag aria-hidden className="size-8 text-fg-muted" />
      )}
    </span>
  );
}

/** The items in the large-icon view's grid: each tile opens its item. */
export function ItemGrid({ items }: { items: StoreItem[] }) {
  return (
    <section
      aria-label="Items"
      className="rounded-md border border-border-default bg-canvas p-3"
    >
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        {items.map((item) => (
          <Link
            key={item.id}
            href={`/store/${item.id}`}
            prefetch={false}
            className="group flex h-full flex-col overflow-hidden rounded-md border border-border-muted"
          >
            <ItemPhoto
              url={item.photoUrl}
              className="border-b border-border-muted"
            />
            <span className="flex flex-1 flex-col gap-1 p-2 group-hover:bg-control-hover">
              <span className={cn(TYPE.small, "line-clamp-2 font-semibold")}>
                {item.name}
              </span>
              <span className={cn(TYPE.small, "text-fg-muted tabular-nums")}>
                {priceRange(item.sizes)}
              </span>
              {item.hidden && (
                <StatusLabel className="self-start">Hidden</StatusLabel>
              )}
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}

/** The member's own orders; a not-paid one opens its order page. */
export function YourOrders({ orders }: { orders: StoreOrder[] }) {
  return (
    <section className="overflow-hidden rounded-md border border-border-default bg-canvas">
      <div className="flex min-h-12 items-center border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h2 className={TYPE.sectionTitle}>Your orders</h2>
      </div>
      <ul>
        {orders.map((o) => {
          const body = (
            <>
              <span className="min-w-0 flex-1">
                <span className={cn(TYPE.itemTitle, "block")}>
                  {itemAndSize(o.itemName, o.size)}
                </span>
                <span
                  className={cn(TYPE.small, "block text-fg-muted tabular-nums")}
                >
                  Order {o.number} · {money(o.totalCents)}
                </span>
              </span>
              <OrderStatusLabel status={o.status} />
            </>
          );
          return (
            <li key={o.id} className="border-border-muted not-first:border-t">
              {o.status === "not-paid" ? (
                <Link
                  href={`/store/orders/${o.id}`}
                  prefetch={false}
                  className="flex min-h-14 items-center gap-3 px-4 py-3 focus-inside hover:bg-control-hover"
                >
                  {body}
                  <ChevronRight
                    aria-hidden
                    className="size-4 shrink-0 text-fg-muted"
                  />
                </Link>
              ) : (
                <div className="flex min-h-14 items-center gap-3 px-4 py-3">
                  {body}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
