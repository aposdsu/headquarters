import { ChevronRight, Lock, Wallet } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { ShowEarlier } from "./show-earlier";
import { Counter } from "@/components/ui/label";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { chargeLabel, dueDay, dueNow } from "@/lib/due-label";
import { money } from "@/lib/money";
import { dayDate, dayDateYear } from "@/lib/term-dates";
import { cn } from "@/lib/utils";
import {
  chargeKey,
  leftOn,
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
  rows,
  indent = false,
  "aria-label": name,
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
  /** Rows that belong to this one, listed under it and indented. */
  rows?: ReactNode;
  /** One of another row's `rows`: its divider starts at the indent. */
  indent?: boolean;
  "aria-label"?: string;
  /** Makes the row a link, with a chevron. */
  href?: string;
}) {
  const line = "flex min-h-14 items-center gap-3 px-4 py-3";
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
  if (rows) {
    return (
      <li aria-label={name} className="border-border-muted not-first:border-t">
        <div className={line}>{body}</div>
        <ul>{rows}</ul>
      </li>
    );
  }
  if (href) {
    return (
      <li aria-label={name} className="border-border-muted not-first:border-t">
        <Link
          href={href}
          prefetch={false}
          className={cn(line, "focus-inside hover:bg-control-hover")}
        >
          {body}
          <ChevronRight aria-hidden className="size-4 shrink-0 text-fg-muted" />
        </Link>
      </li>
    );
  }
  return (
    <li
      aria-label={name}
      className={cn(
        line,
        "border-border-muted",
        indent ? "ml-6 border-t md:ml-8" : "not-first:border-t",
      )}
    >
      {body}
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

export function DueLabel({ charge, today }: { charge: Charge; today: string }) {
  const label = chargeLabel(charge, today);
  if (!label) return null;
  return (
    <StatusLabel variant={label === "Overdue" ? "danger" : "attention"}>
      {label}
    </StatusLabel>
  );
}

/**
 * "$85.00 · $45.00 paid · Due Fri, Mar 19". A fee with no due date says "Due
 * now" the day it's added, then that it was due that day.
 */
export function chargeMeta(c: Charge, today: string): string {
  // A late fee says which dues weren't paid, and by when.
  if (c.detail) return c.detail;
  const when = dueNow(c, today) ? "Due now" : `Due ${dayDate(dueDay(c))}`;
  return c.paidCents
    ? `${money(c.amountCents)} · ${money(c.paidCents)} paid · ${when}`
    : when;
}

/** Everything still owed, oldest due first, with the total in the header. */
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
              label={<DueLabel charge={c} today={today} />}
              meta={chargeMeta(c, today)}
              amount={money(leftOn(c))}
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
    </MoneyBox>
  );
}

type Entry = {
  at: string;
  order: number;
  row: ReactNode;
  /** The first day of the term a charge belongs to. */
  term?: string;
};

const newestFirst = (a: Entry, b: Entry) =>
  b.at.localeCompare(a.at) || b.order - a.order;
const oldestFirst = (a: Entry, b: Entry) =>
  a.at.localeCompare(b.at) || a.order - b.order;

/**
 * This term's and last term's charges (from `from` on), newest first, each
 * with the changes and payments toward it under it, oldest first. A payment
 * from before payments had a charge is a row of its own, by its date. With
 * `terms`, the terms before `from` follow behind "Show earlier".
 * Officers (`officer`) also see who changed dues and the private note; the
 * `…Menu`s give them each row's "…".
 */
export function HistoryBox({
  account,
  from,
  terms,
  today,
  officer = false,
  feeMenu,
  paymentMenu,
  changeMenu,
}: {
  account: Account;
  /** The first day shown: the start of last term. */
  from: string;
  /** Every term, oldest first; with it, charges of earlier terms are offered. */
  terms?: { id: string; startsOn: string }[];
  /** Today, so a date in another year carries its year. */
  today?: string;
  officer?: boolean;
  feeMenu?: (c: Charge) => ReactNode;
  paymentMenu?: (p: Payment) => ReactNode;
  changeMenu?: (c: DuesChange) => ReactNode;
}) {
  const day = (iso: string) =>
    today && iso.slice(0, 4) !== today.slice(0, 4)
      ? dayDateYear(iso)
      : dayDate(iso);
  const charges = new Set(account.charges.map(chargeKey));
  const under = new Map<string, Entry[]>();
  const top: Entry[] = [];
  const older: Entry[] = [];
  const add = (key: string, e: Entry) =>
    under.set(key, [...(under.get(key) ?? []), e]);

  for (const p of account.payments) {
    const key = p.charge && chargeKey(p.charge);
    const toward = key && charges.has(key) ? p.charge : null;
    const meta = [
      day(p.paidOn),
      p.recordedBy && `Recorded by ${p.recordedBy}`,
      p.note,
    ]
      .filter(Boolean)
      .join(" · ");
    const row = (
      <MoneyRow
        key={p.id}
        title="Payment"
        meta={meta}
        amount={money(-p.amountCents)}
        menu={paymentMenu?.(p)}
        indent={Boolean(toward)}
        aria-label={
          toward
            ? `Payment toward ${toward.name}, ${day(p.paidOn)}, ${money(-p.amountCents)}`
            : undefined
        }
      />
    );
    const at = p.paidOn + p.recordedAt.toISOString();
    if (key && toward) add(key, { at, order: 1, row });
    else (p.paidOn >= from ? top : older).push({ at, order: 1, row });
  }
  for (const c of account.changes) {
    add(chargeKey({ kind: "dues", id: c.termId }), {
      at: c.changedOn,
      order: 0,
      row: (
        <MoneyRow
          key={`change-${c.termId}`}
          title="Dues changed"
          meta={[
            day(c.changedOn),
            officer && c.by && `By ${c.by}`,
            `${money(c.fromCents)} to ${money(c.toCents)}`,
          ]
            .filter(Boolean)
            .join(" · ")}
          amount={money(c.toCents - c.fromCents)}
          below={
            c.note && (
              <span className={cn("mt-1 flex items-start gap-1", TYPE.small)}>
                <Lock
                  role="img"
                  aria-label="Note, seen only by money officers"
                  className="mt-0.5 size-3.5 shrink-0 text-fg-muted"
                />
                {c.note}
              </span>
            )
          }
          menu={changeMenu?.(c)}
          indent
        />
      ),
    });
  }
  for (const c of account.charges) {
    // Dues of $0 are nothing owed, so they're no entry.
    if ((c.usualCents ?? c.amountCents) === 0) continue;
    const key = chargeKey(c);
    const rows = (under.get(key) ?? []).sort(oldestFirst);
    // A charge from before `from` still shows while something under it is
    // recent, so a payment toward it is never hidden.
    const term = terms?.find((t) => t.id === c.termId)?.startsOn ?? c.addedOn;
    const early = term < from && !rows.some((r) => r.at >= from);
    (early ? older : top).push({
      at: c.addedOn,
      term,
      order: 0,
      row: (
        <MoneyRow
          key={key}
          title={c.name}
          label={
            c.amountCents > 0 && c.paidCents >= c.amountCents ? (
              <StatusLabel variant="success">Paid</StatusLabel>
            ) : undefined
          }
          meta={[
            day(c.addedOn),
            c.accountType,
            c.kind === "late-fee" && c.forDues && `For ${c.forDues}`,
          ]
            .filter(Boolean)
            .join(" · ")}
          amount={money(c.usualCents ?? c.amountCents)}
          menu={c.kind === "fee" ? feeMenu?.(c) : undefined}
          rows={rows.length ? rows.map((r) => r.row) : undefined}
        />
      ),
    });
  }
  top.sort(newestFirst);
  // The older entries by term, the nearest term first.
  const earlier = (terms ?? [])
    .map((t) => t.startsOn)
    .filter((start) => start < from)
    .reverse()
    .map((start, i, before) =>
      older
        .filter((e) => {
          const at = e.term ?? e.at.slice(0, 10);
          return (
            (i === before.length - 1 || at >= start) &&
            (i === 0 || at < before[i - 1])
          );
        })
        .sort(newestFirst)
        .map((e) => e.row),
    )
    .filter((rows) => rows.length > 0);
  return (
    <MoneyBox title="History">
      {top.length === 0 && <MutedRow>Nothing yet this term or last.</MutedRow>}
      {top.map((e) => e.row)}
      {earlier.length > 0 && <ShowEarlier terms={earlier} />}
    </MoneyBox>
  );
}
