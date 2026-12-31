"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Ellipsis } from "lucide-react";
import { Fragment, useState } from "react";
import { toast } from "sonner";
import { withUndo } from "@/components/ui/undo";
import { Button } from "@/components/ui/button";
import { ByWidth } from "@/components/ui/by-width";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Counter } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { StatusLabel } from "@/components/ui/status-label";
import { TableScroll } from "@/components/ui/table-scroll";
import { TextCell } from "@/components/ui/text-cell";
import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import {
  itemAndSize,
  STATUS_LABEL,
  STATUS_VARIANT,
  type OrderStatus,
} from "@/lib/store";
import { TABLET_UP, useHydrated, useMedia } from "@/lib/use-media";
import { cn, couldnt, within15s } from "@/lib/utils";
import { Pagination, type PageSize } from "../members/pagination";
import {
  markNotPaid,
  markNotPickedUp,
  markPaid,
  markPickedUp,
} from "./actions";
import { CancelOrderDialog } from "./cancel-order";

// The store manager's Orders tab: every order with who placed it, what for and
// whether it's paid, "Show" picking which, and a button per row (or for the
// selected rows) to mark them paid, then picked up. Each mark can be undone
// from its toast. An unpaid order's "…" cancels it, one at a time.

export type Show = OrderStatus | "all";

export type OrderRow = {
  id: string;
  number: number;
  memberName: string;
  itemName: string;
  size: string;
  totalCents: number;
  status: OrderStatus;
  /** "Mar 15", in the chapter's time zone. */
  ordered: string;
};

const SHOW_LABEL: Record<Show, string> = { ...STATUS_LABEL, all: "All" };

const EMPTY: Record<Show, string> = {
  "not-paid": "No orders waiting to be paid.",
  paid: "No paid orders waiting to be picked up.",
  "picked-up": "No orders have been picked up yet.",
  all: "No orders yet.",
};

// Whoever hands orders out on a phone needs the item and size first; the button
// goes last.
const WIDE = [
  "member",
  "order",
  "item",
  "total",
  "ordered",
  "status",
  "button",
] as const;
const PHONE = [
  "member",
  "item",
  "total",
  "status",
  "order",
  "ordered",
  "button",
] as const;
// Until the scripts run the width isn't known, so "Order" and "Ordered" are
// drawn in both widths' places and the styles show one of each.
const EITHER = [
  "member",
  "order",
  "item",
  "total",
  "ordered",
  "status",
  "phoneOrder",
  "phoneOrdered",
  "button",
] as const;
type Column = (typeof EITHER)[number];

const STEP = 50;
const notMarked = (rows: number, to: "paid" | "picked-up") =>
  `mark ${rows === 1 ? "the order" : `${rows} orders`} ${
    to === "paid" ? "paid" : "picked up"
  }`;

export function OrdersTable({
  orders,
  show,
  counts,
}: {
  orders: OrderRow[];
  show: Show;
  counts: Record<OrderStatus, number>;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const wide = useMedia(TABLET_UP);
  const hydrated = useHydrated();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [size, setSize] = useState<PageSize>("50");
  const [page, setPage] = useState(0);
  const [phoneShown, setPhoneShown] = useState(STEP);
  const [cancelling, setCancelling] = useState<OrderRow | null>(null);

  const all = counts["not-paid"] + counts.paid + counts["picked-up"];
  const per = size === "All" ? orders.length || 1 : Number(size);
  const shown = wide
    ? orders.slice(page * per, page * per + per)
    : orders.slice(0, phoneShown);
  const early = hydrated ? undefined : "max-md:hidden";
  const picked = orders.filter((o) => selected.includes(o.id));

  function choose(next: Show) {
    const q = new URLSearchParams(params);
    if (next === "not-paid") q.delete("show");
    else q.set("show", next);
    // One order's link lists only that order. A choice leaves it behind, and
    // adds to the history so Back returns to it.
    const leavingOrder = q.has("order");
    q.delete("order");
    setSelected([]);
    setPage(0);
    router[leavingOrder ? "push" : "replace"](`${path}?${q.toString()}`, {
      scroll: false,
    });
  }

  async function mark(rows: OrderRow[], to: "paid" | "picked-up") {
    const orderIds = rows.map((r) => r.id);
    setBusy(orderIds.length === 1 ? orderIds[0]! : "bulk");
    try {
      const result = await within15s(
        to === "paid" ? markPaid({ orderIds }) : markPickedUp({ orderIds }),
      );
      if (!result.ok) {
        const message =
          result.error === "invalid-input" ? result.fieldErrors[""]?.[0] : null;
        toast.error(message ?? couldnt(notMarked(rows.length, to), null));
        return;
      }
      setSelected([]);
      const undo = withUndo(
        () =>
          void (to === "paid" ? markNotPaid : markNotPickedUp)({ orderIds }),
      );
      if (to === "paid") {
        toast.success(
          rows.length === 1
            ? `Marked paid. ${rows[0]!.memberName} was notified.`
            : `Marked ${rows.length} paid. Each member was notified.`,
          undo,
        );
      } else {
        toast.success(
          rows.length === 1
            ? "Marked picked up."
            : `Marked ${rows.length} picked up.`,
          undo,
        );
      }
    } catch (error) {
      toast.error(couldnt(notMarked(rows.length, to), error));
    } finally {
      setBusy(null);
    }
  }

  const rowButton = (o: OrderRow) =>
    o.status === "picked-up" ? null : (
      <Button
        size="small"
        busy={busy === o.id}
        disabled={busy !== null}
        onClick={() =>
          void mark([o], o.status === "paid" ? "picked-up" : "paid")
        }
      >
        {o.status === "paid" ? "Mark picked up" : "Mark paid"}
      </Button>
    );

  const cells = (o: OrderRow): Record<Column, React.ReactNode> => {
    const member = (
      <td className="sticky left-0 z-10 max-w-32 bg-canvas py-2 pr-4 pl-2 md:static md:max-w-none md:bg-transparent md:pr-3 lg:pr-4">
        <span className="flex items-center gap-1">
          <Checkbox
            label={`Select order ${o.number}`}
            checked={selected.includes(o.id)}
            onCheckedChange={(on) =>
              setSelected((s) =>
                on ? [...s, o.id] : s.filter((id) => id !== o.id),
              )
            }
          />
          <span className="ml-2">{o.memberName}</span>
        </span>
      </td>
    );
    const order = (onlyOn?: string) => (
      <td className={cn("px-4 py-2 whitespace-nowrap md:px-3 lg:px-4", onlyOn)}>
        <span className="md:hidden lg:inline">{o.number}</span>
        <span className="hidden md:inline lg:hidden">
          {o.number} · {o.ordered}
        </span>
      </td>
    );
    const item = (
      <TextCell
        text={itemAndSize(o.itemName, o.size)}
        className="md:px-3 lg:px-4"
      />
    );
    const total = (
      <td className="px-4 py-2 text-right whitespace-nowrap md:px-3 lg:px-4">
        {money(o.totalCents)}
      </td>
    );
    const ordered = (onlyOn?: string) => (
      <td
        className={cn(
          "px-4 py-2 whitespace-nowrap md:hidden md:px-3 lg:table-cell lg:px-4",
          onlyOn,
        )}
      >
        {o.ordered}
      </td>
    );
    // Any other choice in Show fixes it to one status.
    const status = show === "all" && (
      <td className="px-4 py-2 md:px-3 lg:px-4">
        <StatusLabel variant={STATUS_VARIANT[o.status]}>
          {STATUS_LABEL[o.status]}
        </StatusLabel>
      </td>
    );
    const button = (
      <td className="px-4 py-2 md:px-3 lg:px-4">
        <span className="flex items-center justify-end gap-1">
          {rowButton(o)}
          {o.status === "not-paid" && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild disabled={busy !== null}>
                <Button
                  variant="invisible"
                  size="icon"
                  aria-label={`More for order ${o.number}`}
                  className="-mr-2"
                >
                  <Ellipsis aria-hidden className="text-fg-muted" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() => setCancelling(o)}
                  className="text-danger-fg"
                >
                  Cancel order…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </span>
      </td>
    );
    return {
      member,
      order: order(early),
      item,
      total,
      ordered: ordered(early),
      status,
      button,
      phoneOrder: order("md:hidden"),
      phoneOrdered: ordered("md:hidden lg:hidden"),
    };
  };

  const heads = (): Record<Column, React.ReactNode> => {
    const order = (onlyOn?: string) => (
      <th className={cn("px-4 md:px-3 lg:px-4", onlyOn)}>Order</th>
    );
    const ordered = (onlyOn?: string) => (
      <th
        className={cn("px-4 md:hidden md:px-3 lg:table-cell lg:px-4", onlyOn)}
      >
        Ordered
      </th>
    );
    return {
      member: (
        <th className="sticky left-0 z-10 bg-canvas-subtle py-2 pr-4 pl-2 md:static md:pr-3 lg:pr-4">
          <span className="flex items-center gap-1">
            <Checkbox
              label="Select all"
              checked={
                shown.length > 0 && shown.every((o) => selected.includes(o.id))
              }
              onCheckedChange={(on) =>
                setSelected(on ? shown.map((o) => o.id) : [])
              }
            />
            <span className="ml-2">Member</span>
          </span>
        </th>
      ),
      order: order(early),
      item: <th className="px-4 md:px-3 lg:px-4">Item and size</th>,
      total: <th className="px-4 text-right md:px-3 lg:px-4">Total</th>,
      ordered: ordered(early),
      status: show === "all" && (
        <th className="px-4 md:px-3 lg:px-4">Status</th>
      ),
      button: (
        <th className="px-4 md:px-3 lg:px-4">
          <span className="sr-only">Mark</span>
        </th>
      ),
      phoneOrder: order("md:hidden"),
      phoneOrdered: ordered("md:hidden lg:hidden"),
    };
  };

  const columns: readonly Column[] = !hydrated ? EITHER : wide ? WIDE : PHONE;
  const headings = heads();

  const canPay = picked.some((o) => o.status === "not-paid");
  const canPickUp = picked.some((o) => o.status === "paid");

  return (
    <div>
      <section
        aria-label="Orders"
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <div className="flex min-h-12 flex-wrap items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
          {picked.length > 0 ? (
            <>
              <h2 className={cn(TYPE.sectionTitle, "tabular-nums")}>
                {picked.length} selected
              </h2>
              <span className="ml-auto flex items-center gap-2">
                <Button
                  size="small"
                  busy={busy === "bulk"}
                  disabled={busy !== null || !canPay}
                  onClick={() =>
                    void mark(
                      picked.filter((o) => o.status === "not-paid"),
                      "paid",
                    )
                  }
                >
                  Mark paid
                </Button>
                <Button
                  size="small"
                  disabled={busy !== null || !canPickUp}
                  onClick={() =>
                    void mark(
                      picked.filter((o) => o.status === "paid"),
                      "picked-up",
                    )
                  }
                >
                  Mark picked up
                </Button>
              </span>
            </>
          ) : (
            <>
              <Select
                aria-label="Show"
                // While one order is open, nothing is chosen, so that choosing
                // what the closed select reads still counts as a choice.
                value={params.has("order") ? "" : show}
                placeholder={SHOW_LABEL[show]}
                onChange={(next) => choose(next as Show)}
                options={(
                  ["not-paid", "paid", "picked-up", "all"] as const
                ).map((s) => ({
                  value: s,
                  label: `${SHOW_LABEL[s]} (${s === "all" ? all : counts[s]})`,
                  closed: SHOW_LABEL[s],
                }))}
                className="w-40 data-[placeholder]:text-fg-default"
              />
              {/* The Orders tab already counts the ones not paid. This counts
                  the rows listed, which one order's own link cuts to one. */}
              {show !== "not-paid" && <Counter>{orders.length}</Counter>}
            </>
          )}
        </div>
        {orders.length === 0 ? (
          <p className="flex min-h-11 items-center px-4 py-3 text-fg-muted">
            {EMPTY[show]}
          </p>
        ) : (
          <TableScroll>
            <table className="w-full text-sm leading-5 tabular-nums">
              <thead className="bg-canvas-subtle text-xs leading-4.5 font-semibold text-fg-muted">
                <tr className="h-9 text-left">
                  {columns.map((id) => (
                    <Fragment key={id}>{headings[id]}</Fragment>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((o) => {
                  const cell = cells(o);
                  return (
                    <tr
                      key={o.id}
                      className="h-11 border-t border-border-muted"
                    >
                      {columns.map((id) => (
                        <Fragment key={id}>{cell[id]}</Fragment>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
        )}
      </section>
      <ByWidth desktop={wide} at="md">
        {(paged) =>
          paged
            ? orders.length > per && (
                <Pagination
                  size={size}
                  onSize={(s) => {
                    setSize(s);
                    setPage(0);
                  }}
                  from={page * per + 1}
                  to={Math.min(orders.length, page * per + per)}
                  total={orders.length}
                  onPrevious={page > 0 ? () => setPage(page - 1) : undefined}
                  onNext={
                    (page + 1) * per < orders.length
                      ? () => setPage(page + 1)
                      : undefined
                  }
                />
              )
            : orders.length > STEP && (
                <div className="mt-4 flex flex-col items-center gap-2">
                  <span
                    className={cn("text-fg-muted tabular-nums", TYPE.small)}
                  >
                    {shown.length} of {orders.length}
                  </span>
                  {shown.length < orders.length ? (
                    <Button onClick={() => setPhoneShown((n) => n + STEP)}>
                      {orders.length - shown.length > STEP
                        ? `Show ${STEP} more`
                        : `Show the last ${orders.length - shown.length}`}
                    </Button>
                  ) : (
                    <span
                      className={cn("text-fg-muted tabular-nums", TYPE.small)}
                    >
                      That&rsquo;s all {orders.length}.
                    </span>
                  )}
                </div>
              )
        }
      </ByWidth>
      {cancelling && (
        <CancelOrderDialog
          order={cancelling}
          open
          onOpenChange={(open) => !open && setCancelling(null)}
          title={`Cancel ${cancelling.memberName}'s order ${cancelling.number}?`}
          description={`It's removed from the orders, and ${cancelling.memberName} won't owe its ${money(cancelling.totalCents)}.`}
          done={() =>
            setSelected((s) => s.filter((id) => id !== cancelling.id))
          }
        />
      )}
    </div>
  );
}
