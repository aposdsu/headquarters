import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { Flash } from "@/components/ui/flash";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TYPE } from "@/components/ui/type";
import { dueDay, dueLabel, dueNow } from "@/lib/due-label";
import { money } from "@/lib/money";
import { dayDate } from "@/lib/term-dates";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { getWhatIOwe, unpaid, type Charge } from "@/server/dues";
import { isOn } from "@/server/features/check";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { getVenmoAccount, listUnpaidOrders } from "@/server/store";
import { reportBlockError } from "@/server/home-block-errors";
import {
  chargeMeta,
  DueLabel,
  MoneyBox,
  MutedRow,
  owedTotal,
} from "../money/parts";
import { storeOrderRows } from "./store-rows";
import { TryAgain } from "../requirements/try-again";

const SHOWN = 3;

/**
 * What I owe on the home page: up to three things still owed, each a link to
 * What I owe, with the due label on the meta line so long titles keep their
 * room, then store orders not paid, each a link to its order. Nothing while
 * the dues switch is off.
 */
export async function WhatIOweBox() {
  const access = await getRequestAccess();
  if (!access || !(await isOn(getDb(), "dues", access))) return null;
  return (
    <Suspense fallback={<Loading />}>
      <Owed />
    </Suspense>
  );
}

const box = (children: ReactNode) => (
  <MoneyBox
    title="What I owe"
    aside={
      <Link href="/owe" className={cn("text-link", TYPE.small)}>
        See all
      </Link>
    }
  >
    {children}
  </MoneyBox>
);

function Loading() {
  return box(
    <li aria-busy>
      <SkeletonRows widths={[60, 45]} />
    </li>,
  );
}

async function Owed() {
  const actor = await getRequestActor();
  if (!actor) return null;
  const db = getDb();
  let account: Awaited<ReturnType<typeof getWhatIOwe>>;
  let settings: Awaited<ReturnType<typeof getChapterSettings>>;
  let orders: Awaited<ReturnType<typeof listUnpaidOrders>>;
  let venmo: string | null;
  try {
    [account, settings, orders, venmo] = await Promise.all([
      getWhatIOwe(db, actor),
      getChapterSettings(db),
      listUnpaidOrders(db, actor, actor.memberId),
      getVenmoAccount(db),
    ]);
  } catch (error) {
    reportBlockError(error);
    // Only this box failed: the rest of Home still works.
    return box(
      <li className="p-4">
        <Flash variant="danger" action={<TryAgain />}>
          Couldn&rsquo;t load what you owe.
        </Flash>
      </li>,
    );
  }
  const today = chapterToday(settings.timeZone);
  const others = storeOrderRows(orders, { member: true, venmo: !!venmo });
  // Charges first, oldest due first, then store orders, as To pay lists them.
  const rows = [
    ...unpaid(account).map((c) => ({
      key: `${c.kind}-${c.id}`,
      title: c.name,
      meta: (
        <>
          <DueLabel dueOn={dueDay(c)} today={today} />
          {c.kind === "late-fee" ? chargeMeta(c, today) : dueText(c, today)}
        </>
      ),
      amountCents: c.amountCents - c.paidCents,
      href: "/owe",
    })),
    ...others.map((r) => ({ ...r, href: r.href ?? "/owe" })),
  ];
  const row =
    "flex min-h-14 items-center gap-3 px-4 py-3 hover:bg-control-hover";
  return box(
    <>
      {rows.length === 0 && <MutedRow>You don&apos;t owe anything.</MutedRow>}
      {rows.slice(0, SHOWN).map((r) => (
        <li key={r.key} className="border-border-muted not-first:border-t">
          <Link href={r.href} className={row}>
            <span className="min-w-0 flex-1">
              <span className={cn("block truncate", TYPE.itemTitle)}>
                {r.title}
              </span>
              <span
                className={cn(
                  "flex items-center gap-2 text-fg-muted tabular-nums",
                  TYPE.small,
                )}
              >
                {r.meta}
              </span>
            </span>
            <span className="tabular-nums">{money(r.amountCents)}</span>
          </Link>
        </li>
      ))}
      {rows.length > SHOWN && (
        <li className="border-t border-border-muted">
          <Link href="/owe" className={cn(row, "text-fg-muted")}>
            {rows.length - SHOWN} more
          </Link>
        </li>
      )}
      {rows.length > 1 && (
        <li className="flex min-h-11 items-center border-t border-border-muted bg-canvas-subtle px-4 py-3 font-semibold">
          <span className="flex-1">Total</span>
          <span className="tabular-nums">
            {money(owedTotal(account, others))}
          </span>
        </li>
      )}
    </>,
  );
}

/** The date after a due label, "Due Fri, Mar 19" without one, or "Due now". */
const dueText = (c: Charge, today: string) => {
  if (dueNow(c, today)) return "Due now";
  const day = dayDate(dueDay(c));
  return dueLabel(dueDay(c), today) ? day : `Due ${day}`;
};
