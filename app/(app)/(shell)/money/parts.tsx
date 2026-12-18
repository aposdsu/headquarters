import { ChevronRight, Lock, Wallet } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Counter } from "@/components/ui/label";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import { dayDate } from "@/lib/term-dates";
import { cn } from "@/lib/utils";
import {
  dueLabel,
  unpaid,
  type Account,
  type Charge,
  type DuesChange,
  type Payment,
} from "@/server/dues";

// The parts every money page shares: a box with its total in the header,
// the To pay box and the History box, which a member sees on What I owe and
// the Treasurer sees on the member's account.

/** A box whose header's aside is a figure (600, tabular), not a muted note. */
export function MoneyBox({
  title,
  count,
  total,
  aside,
  children,
}: {
  title: string;
  count?: number;
  /** The figure on the right of the header. */
  total?: string;
  /** Anything else on the right of the header. */
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-md border border-border-default bg-canvas">
      <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h2 className={TYPE.sectionTitle}>{title}</h2>
        {count !== undefined && <Counter>{count}</Counter>}
        {(total || aside) && (
          <span className="ml-auto flex items-center gap-2">
            {aside}
            {total && (
              <span className="font-semibold tabular-nums">{total}</span>
            )}
          </span>
        )}
      </div>
      <ul>{children}</ul>
    </section>
  );
}

/** A row: the title (and a label), the meta line, the amount on the right. */
export function MoneyRow({
  title,
  label,
  meta,
  amount,
  amountNote,
  menu,
  below,
  href,
}: {
  title: string;
  label?: ReactNode;
  meta: string;
  amount: string;
  /** A small line under the amount, such as where it comes from. */
  amountNote?: string | null;
  /** The officer's "…" button. */
  menu?: ReactNode;
  /** A third line, such as a private note. */
  below?: ReactNode;
  /** Makes the row a link, with a chevron. */
  href?: string;
}) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={TYPE.itemTitle}>{title}</span>
          {label}
        </span>
        <span className={cn("block text-fg-muted tabular-nums", TYPE.small)}>
          {meta}
        </span>
        {below}
      </span>
      <span className="text-right tabular-nums">
        {amount}
        {amountNote && (
          <span className={cn("block text-fg-muted", TYPE.small)}>
            {amountNote}
          </span>
        )}
      </span>
      {menu}
    </>
  );
  const row = "flex min-h-14 items-center gap-3 px-4 py-3";
  return (
    <li className={cn("border-border-muted not-first:border-t", !href && row)}>
      {href ? (
        <Link
          href={href}
          prefetch={false}
          className={cn(row, "hover:bg-control-hover")}
        >
          {body}
          <ChevronRight aria-hidden className="size-4 shrink-0 text-fg-muted" />
        </Link>
      ) : (
        body
      )}
    </li>
  );
}

/** Something owed that isn't a charge, such as a store order not paid. */
export type OwedRow = {
  key: string;
  title: string;
  meta: string;
  amountCents: number;
  href?: string;
};

/** What's owed in all: dues and fees, and the other rows. */
export const owedTotal = (account: Account, others: OwedRow[] = []) =>
  others.reduce((sum, r) => sum + r.amountCents, account.owedCents);

export function MutedRow({ children }: { children: ReactNode }) {
  return (
    <li className="flex min-h-11 items-center border-border-muted px-4 py-3 text-fg-muted not-first:border-t">
      {children}
    </li>
  );
}

export function DueLabel({
  dueOn,
  today,
}: {
  dueOn: string | null;
  today: string;
}) {
  const label = dueLabel(dueOn, today);
  if (!label) return null;
  return (
    <StatusLabel variant={label === "Overdue" ? "danger" : "attention"}>
      {label}
    </StatusLabel>
  );
}

/** "$85.00 · $45.00 paid · Due Fri, Mar 19", or "Added Mon, Mar 8" for a fee due now. */
export function chargeMeta(c: Charge): string {
  // A late fee says which dues weren't paid, and by when.
  if (c.detail) return c.detail;
  const when = c.dueOn
    ? `Due ${dayDate(c.dueOn)}`
    : `Added ${dayDate(c.addedOn)}`;
  return c.paidCents
    ? `${money(c.amountCents)} · ${money(c.paidCents)} paid · ${when}`
    : when;
}

/**
 * Everything still owed, oldest due first, with the total in the header and
 * a Total row once there are two things.
 */
export function ToPayBox({
  account,
  others = [],
  today,
  menu,
}: {
  account: Account;
  /** Rows after the charges, such as store orders not paid. */
  others?: OwedRow[];
  today: string;
  /** The officer's "…" for a fee row. */
  menu?: (c: Charge) => ReactNode;
}) {
  const rows = unpaid(account);
  const count = rows.length + others.length;
  const total = money(owedTotal(account, others));
  return (
    <MoneyBox title="To pay" count={count} total={count ? total : undefined}>
      {count === 0 ? (
        <li className="flex flex-col items-center gap-2 p-8 text-center">
          <Wallet aria-hidden className="size-6 text-fg-muted" />
          <p className="text-base leading-6 font-semibold">
            You don&apos;t owe anything
          </p>
          <p className="text-fg-muted">
            Dues, fees and store orders show here when there&apos;s something to
            pay.
          </p>
        </li>
      ) : (
        <>
          {rows.map((c) => (
            <MoneyRow
              key={`${c.kind}-${c.id}`}
              title={c.name}
              label={<DueLabel dueOn={c.dueOn} today={today} />}
              meta={chargeMeta(c)}
              amount={money(c.amountCents - c.paidCents)}
              menu={c.kind === "fee" ? menu?.(c) : undefined}
            />
          ))}
          {others.map((r) => (
            <MoneyRow
              key={r.key}
              title={r.title}
              meta={r.meta}
              amount={money(r.amountCents)}
              href={r.href}
            />
          ))}
        </>
      )}
      {count > 1 && (
        <li className="flex min-h-11 items-center border-t border-border-muted bg-canvas-subtle px-4 py-3 font-semibold">
          <span className="flex-1">Total</span>
          <span className="tabular-nums">{total}</span>
        </li>
      )}
    </MoneyBox>
  );
}

type Entry =
  | { at: string; order: number; charge: Charge }
  | { at: string; order: number; payment: Payment }
  | { at: string; order: number; change: DuesChange };

/**
 * Dues, fees, payments and changes to dues from `from` on, newest first.
 * Officers (`officer`) also see who changed dues and the private note; the
 * `…Menu`s give them each row's "…".
 */
export function HistoryBox({
  account,
  from,
  officer = false,
  feeMenu,
  paymentMenu,
  changeMenu,
}: {
  account: Account;
  /** The first day shown: the start of last term. */
  from: string;
  officer?: boolean;
  feeMenu?: (c: Charge) => ReactNode;
  paymentMenu?: (p: Payment) => ReactNode;
  changeMenu?: (c: DuesChange) => ReactNode;
}) {
  const entries: Entry[] = [
    // Dues of $0 are nothing owed, so they're no entry.
    ...account.charges
      .filter((c) => (c.usualCents ?? c.amountCents) > 0)
      .map((charge) => ({
        at: charge.addedOn,
        order: 0,
        charge,
      })),
    ...account.payments.map((payment) => ({
      at: payment.paidOn,
      order: 1,
      payment,
    })),
    ...account.changes.map((change) => ({
      at: change.changedOn,
      order: 2,
      change,
    })),
  ]
    .filter((e) => e.at >= from)
    .sort((a, b) => b.at.localeCompare(a.at) || b.order - a.order);
  return (
    <MoneyBox title="History">
      {entries.length === 0 && (
        <MutedRow>Nothing yet this term or last.</MutedRow>
      )}
      {entries.map((e) =>
        "change" in e ? (
          <MoneyRow
            key={`change-${e.change.termId}`}
            title={`${e.change.name} changed`}
            meta={[
              dayDate(e.change.changedOn),
              officer && e.change.by && `By ${e.change.by}`,
              `${money(e.change.fromCents)} to ${money(e.change.toCents)}`,
            ]
              .filter(Boolean)
              .join(" · ")}
            amount={money(e.change.toCents - e.change.fromCents)}
            below={
              e.change.note && (
                <span className={cn("mt-1 flex items-start gap-1", TYPE.small)}>
                  <Lock
                    role="img"
                    aria-label="Note, seen only by money officers"
                    className="mt-0.5 size-3.5 shrink-0 text-fg-muted"
                  />
                  {e.change.note}
                </span>
              )
            }
            menu={changeMenu?.(e.change)}
          />
        ) : "charge" in e ? (
          <MoneyRow
            key={`${e.charge.kind}-${e.charge.id}`}
            title={e.charge.name}
            meta={[dayDate(e.charge.addedOn), e.charge.accountType]
              .filter(Boolean)
              .join(" · ")}
            amount={money(e.charge.usualCents ?? e.charge.amountCents)}
            menu={e.charge.kind === "fee" ? feeMenu?.(e.charge) : undefined}
          />
        ) : (
          <MoneyRow
            key={e.payment.id}
            title="Payment"
            meta={[
              dayDate(e.payment.paidOn),
              e.payment.recordedBy && `Recorded by ${e.payment.recordedBy}`,
              e.payment.note,
            ]
              .filter(Boolean)
              .join(" · ")}
            amount={money(-e.payment.amountCents)}
            menu={paymentMenu?.(e.payment)}
          />
        ),
      )}
    </MoneyBox>
  );
}
