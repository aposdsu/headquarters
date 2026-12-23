import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { CodeToCopy } from "@/components/codes";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { getRequestActor } from "@/server/request";
import { getOrder } from "@/server/store";
import { Page } from "../../../../_shell/page-frame";
import { OrderStatusLabel } from "../../parts";
import { CancelOrder } from "../../cancel-order";

// An order: how to pay for it on Venmo while it's unpaid (HQ never takes the
// payment), then that it's paid and waiting to be picked up.
export const instant = false;

type Props = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A labelled fact: the muted label column, then the value. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[96px_minmax(0,1fr)] items-start gap-x-2 py-2 md:grid-cols-[120px_minmax(0,1fr)]">
      <dt className="flex min-h-10 items-center text-fg-muted">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

export default async function StoreOrderPage({ params }: Props) {
  await requireFeature("store");
  const [{ id }, actor] = await Promise.all([params, getRequestActor()]);
  if (!actor || !UUID.test(id)) notFound();
  const order = await getOrder(getDb(), actor, id);
  if (!order) notFound();
  const unpaid = order.status === "not-paid";
  const venmo = unpaid ? order.venmoAccount : null;
  const title = unpaid
    ? `Order ${order.number} placed`
    : `Order ${order.number} is paid`;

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
          bar ? "flex-1 md:flex-none" : "w-full",
        )}
      >
        <ExternalLink aria-hidden />
        Open Venmo
      </a>
    );

  return (
    <Page title={title} width="list" titleInContent>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_var(--side-column)]">
        <div className="flex min-w-0 flex-col">
          <div className="flex flex-wrap items-center gap-2">
            <h1
              id="page-title"
              tabIndex={-1}
              className="text-xl leading-7 font-semibold lg:text-2xl lg:leading-8"
            >
              {title}
            </h1>
            {!unpaid && <OrderStatusLabel status={order.status} />}
          </div>
          <p className="mt-1">
            {order.status === "paid"
              ? "Pick it up from whoever runs the store."
              : order.status === "picked-up"
                ? null
                : venmo
                  ? "Pay for it on Venmo. You’ll get a notification when it’s marked paid."
                  : "Pay the Treasurer the way the chapter asks."}
          </p>
          {venmo && (
            <dl className="mt-4 rounded-md border border-border-default bg-canvas px-4 py-2">
              <Fact label="Pay">
                <span className="flex min-h-10 items-center font-semibold tabular-nums">
                  {money(order.totalCents)}
                </span>
              </Fact>
              <Fact label="To">
                <CodeToCopy code={venmo} label="Copy Venmo account" />
              </Fact>
              <Fact label="Note">
                <CodeToCopy
                  code={`Order ${order.number}`}
                  label="Copy the note"
                />
                <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
                  So your payment can be matched to the order.
                </p>
              </Fact>
            </dl>
          )}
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
          <div
            data-bottom-bar
            className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:justify-end md:px-6 lg:hidden"
          >
            {openVenmo(true)}
          </div>
        </>
      )}
    </Page>
  );
}
