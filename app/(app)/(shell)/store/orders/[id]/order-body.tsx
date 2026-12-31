import { ExternalLink } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { CodeToCopy } from "@/components/codes";
import { buttonClass } from "@/components/ui/button";
import { ActionBar } from "@/components/ui/details-panel";
import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import { itemAndSize } from "@/lib/store";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { getRequestActor } from "@/server/request";
import { getOrder } from "@/server/store";
import { OrderStatusLabel } from "../../parts";
import { CancelOrder } from "../../cancel-order";

// An order: what it is and how to pay for it on Venmo while it's unpaid (the
// app never takes the payment), then who to collect it from once it's paid.
// For its own page, and for the details panel beside Notifications, where
// it's arranged as on phones.

/** The Venmo bar, sticky at the bottom on phones and tablets. */
const VENMO_BAR =
  "fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:justify-end md:px-6 lg:hidden";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A labelled fact: the muted label column, then the value. */
function Fact({
  label,
  narrow,
  children,
}: {
  label: string;
  narrow: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={
        narrow
          ? "grid grid-cols-[96px_minmax(0,1fr)] items-start gap-x-2 py-2"
          : "grid grid-cols-[96px_minmax(0,1fr)] items-start gap-x-2 py-2 md:grid-cols-[120px_minmax(0,1fr)]"
      }
    >
      <dt className="flex min-h-10 items-center text-fg-muted">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

/** Who to collect a paid order from, by name. */
function pickUpFrom(runners: string[]): string {
  if (runners.length === 0) return "Pick it up from whoever runs the store.";
  if (runners.length === 1) {
    return `Pick it up from ${runners[0]}, who runs the store.`;
  }
  if (runners.length === 2) {
    return `Pick it up from ${runners[0]} or ${runners[1]}, who run the store.`;
  }
  return `Pick it up from anyone who runs the store: ${runners[0]}, ${runners[1]} and ${runners.length - 2} more.`;
}

/**
 * The order's title and its body: the full page's, or the panel's with no
 * heading, link back or side column. Null when it isn't this member's.
 */
export async function orderPage(
  id: string,
  { narrow = false }: { narrow?: boolean } = {},
): Promise<{ title: string; body: ReactNode } | null> {
  await requireFeature("store");
  const actor = await getRequestActor();
  if (!actor || !UUID.test(id)) return null;
  const order = await getOrder(getDb(), actor, id);
  if (!order) return null;
  const unpaid = order.status === "not-paid";
  const venmo = unpaid ? order.venmoAccount : null;
  const title = `Order ${order.number}`;
  const item = `${itemAndSize(order.itemName, order.size)}${order.quantity > 1 ? ` × ${order.quantity}` : ""}`;

  const back = (
    <Link href="/store" className="text-link">
      Back to the store
    </Link>
  );
  const openVenmo = (bar: boolean) =>
    venmo && (
      <a
        href={`https://venmo.com/u/${encodeURIComponent(venmo.slice(1))}`}
        target="_blank"
        rel="noreferrer"
        className={buttonClass(
          "default",
          bar ? "bar" : "control",
          bar ? (narrow ? "flex-1" : "flex-1 md:flex-none") : "w-full",
        )}
      >
        <ExternalLink aria-hidden />
        Open Venmo
      </a>
    );

  const details = (
    <>
      <div className={narrow ? undefined : "mt-1"}>
        <OrderStatusLabel status={order.status} />
      </div>
      <p className="mt-2">
        {order.status === "paid"
          ? pickUpFrom(order.runners)
          : order.status === "picked-up"
            ? order.pickedUpOn && `Picked up ${order.pickedUpOn}.`
            : venmo
              ? "Pay for it on Venmo. You’ll get a notification when it’s marked paid."
              : "Pay the Treasurer the way the chapter asks."}
      </p>
      <dl className="mt-4 rounded-md border border-border-default bg-canvas px-4 py-2">
        {/* So a member with two orders knows which this is. */}
        <Fact label="Item" narrow={narrow}>
          <span className="flex min-h-10 items-center">{item}</span>
        </Fact>
        <Fact label={unpaid ? "Pay" : "Paid"} narrow={narrow}>
          <span className="flex min-h-10 items-center font-semibold tabular-nums">
            {money(order.totalCents)}
          </span>
        </Fact>
        {venmo && (
          <>
            <Fact label="To" narrow={narrow}>
              <CodeToCopy code={venmo} label="Copy Venmo account" />
            </Fact>
            <Fact label="Note" narrow={narrow}>
              <CodeToCopy
                code={`Order ${order.number}`}
                label="Copy the note"
              />
              <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
                So your payment can be matched to the order.
              </p>
            </Fact>
          </>
        )}
      </dl>
    </>
  );

  if (narrow) {
    return {
      title,
      body: (
        <>
          {details}
          {unpaid && <CancelOrder order={order} className="mt-6" />}
          {venmo && (
            <ActionBar className={VENMO_BAR}>{openVenmo(true)}</ActionBar>
          )}
        </>
      ),
    };
  }

  return {
    title,
    body: (
      <>
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_var(--side-column)]">
          <div className="flex min-w-0 flex-col">
            <h1
              id="page-title"
              tabIndex={-1}
              className="text-xl leading-7 font-semibold lg:text-2xl lg:leading-8"
            >
              {title}
            </h1>
            {details}
            <p className="mt-4 lg:hidden">{back}</p>
            {unpaid && <CancelOrder order={order} className="mt-6 lg:hidden" />}
          </div>
          <div className="hidden flex-col gap-4 lg:flex">
            {openVenmo(false)}
            <p>{back}</p>
            {unpaid && <CancelOrder order={order} />}
          </div>
        </div>
        {venmo && (
          <>
            <div aria-hidden className="h-17.25 lg:hidden" />
            <ActionBar className={VENMO_BAR}>{openVenmo(true)}</ActionBar>
          </>
        )}
      </>
    ),
  };
}
