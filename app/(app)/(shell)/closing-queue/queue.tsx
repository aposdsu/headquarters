"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { RequirementLabel } from "@/components/requirement-label";
import { Counter } from "@/components/ui/label";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { cn } from "@/lib/utils";
import type { CreditLabel } from "@/server/closing";

type ToClose = {
  id: string;
  title: string;
  mine: boolean;
  /** "Sat, Mar 13" */
  ended: string;
  waitedDays: number;
  overdue: boolean;
  onList: number;
  sentAttendance: number;
  credit: CreditLabel[];
};

type ToApprove = {
  id: string;
  title: string;
  closed: string;
  closedBy: string;
  approved: number;
  rejected: number;
  credit: CreditLabel[];
};

type Suggested = {
  id: string;
  title: string;
  /** "Fri, Mar 26 · 7:00 PM · Suggested by Jordan Lee 2 days ago" */
  line: string;
  credit: CreditLabel[];
};

const closePage = (id: string) => `/events/${id}/close`;
const days = (n: number) =>
  n === 0 ? "under a day" : `${n} ${n === 1 ? "day" : "days"}`;

function Labels({
  overdue,
  credit,
}: {
  overdue?: boolean;
  credit: CreditLabel[];
}) {
  return (
    <span className="flex flex-wrap gap-2">
      {overdue && <StatusLabel variant="danger">Overdue</StatusLabel>}
      {credit.map((c) => (
        <RequirementLabel key={c.text} color={c.color}>
          {c.text}
        </RequirementLabel>
      ))}
    </span>
  );
}

function Box({
  title,
  count,
  untitled = false,
  children,
}: {
  title: string;
  count: number;
  /** No header: something above already says what it holds and how many. */
  untitled?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={untitled ? title : undefined}
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      {!untitled && (
        <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
          <h2 className={TYPE.sectionTitle}>{title}</h2>
          <Counter>{count}</Counter>
        </div>
      )}
      {children}
    </section>
  );
}

/** A link row: the title, its line in muted text, then its labels. */
function LinkRow({
  href,
  title,
  line,
  labels,
}: {
  href: string;
  title: string;
  line: string;
  labels: ReactNode;
}) {
  return (
    <li>
      <Link
        href={href}
        className="flex flex-col gap-1 px-4 py-3 focus-inside hover:bg-control-hover"
      >
        <span className="font-semibold">{title}</span>
        <span className={cn("text-fg-muted", TYPE.small)}>{line}</span>
        {labels}
      </Link>
    </li>
  );
}

const cell = "px-4 py-2";
const number = "px-4 py-2 text-right tabular-nums";

function WaitingToClose({
  rows,
  untitled,
}: {
  rows: ToClose[];
  untitled: boolean;
}) {
  if (rows.length === 0) {
    return (
      <Box title="Waiting to be closed" count={0} untitled={untitled}>
        <p className="flex min-h-11 items-center px-4 py-3 text-fg-muted">
          No events waiting to be closed.
        </p>
      </Box>
    );
  }
  return (
    <Box
      title="Waiting to be closed"
      count={rows.length}
      untitled={untitled}
    >
      {/* Phones and tablets: link rows. */}
      <ul className="divide-y divide-border-muted lg:hidden">
        {rows.map((e) => (
          <LinkRow
            key={e.id}
            href={closePage(e.id)}
            title={e.title}
            line={[
              `Ended ${e.ended}`,
              `waiting ${days(e.waitedDays)}`,
              `${e.onList} on the list`,
              // Only when someone sent attendance: claims for the closer to read.
              e.sentAttendance > 0 && `${e.sentAttendance} sent attendance`,
            ]
              .filter(Boolean)
              .join(" · ")}
            labels={<Labels overdue={e.overdue} credit={e.credit} />}
          />
        ))}
      </ul>
      {/* Desktop: a table, each row opening the Close event page. */}
      <table className="hidden w-full text-sm leading-5 lg:table">
        <thead className="bg-canvas-subtle text-xs leading-4.5 text-fg-muted">
          <tr className="h-9 text-left">
            <th className={cn(cell, "font-semibold")}>Event</th>
            <th className={cn(cell, "font-semibold")}>Ended</th>
            <th className={cn(number, "font-semibold")}>Waiting</th>
            <th className={cn(number, "font-semibold")}>On the list</th>
            <th className={cn(number, "font-semibold")}>Sent attendance</th>
            <th className={cn(cell, "font-semibold")}>Credit</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            <tr
              key={e.id}
              className="relative h-11 border-t border-border-muted hover:bg-control-hover"
            >
              <td className={cell}>
                <Link
                  href={closePage(e.id)}
                  className="font-semibold after:absolute after:inset-0"
                >
                  {e.title}
                </Link>
              </td>
              <td className={cn(cell, "whitespace-nowrap")}>{e.ended}</td>
              <td className={cn(number, "whitespace-nowrap")}>
                {e.overdue ? (
                  <span className="inline-flex items-center gap-2">
                    <StatusLabel variant="danger">Overdue</StatusLabel>
                    <span className="font-semibold text-danger-fg">
                      {days(e.waitedDays)}
                    </span>
                  </span>
                ) : (
                  days(e.waitedDays)
                )}
              </td>
              <td className={number}>{e.onList}</td>
              <td className={number}>{e.sentAttendance}</td>
              <td className={cell}>
                <Labels credit={e.credit} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Box>
  );
}

export function ClosingQueue({
  tabs,
  suggestions,
  toClose,
  toApprove,
}: {
  /** Suggested events this member can approve. */
  suggestions: Suggested[];
  /** Can close any event, so Mine and All split the list. */
  tabs: boolean;
  toClose: ToClose[];
  toApprove: ToApprove[];
}) {
  const [tab, setTab] = useState<"mine" | "all">("mine");
  const mine = toClose.filter((e) => e.mine);
  return (
    <div className="flex flex-col gap-6">
      {suggestions.length > 0 && (
        <Box title="Waiting for approval" count={suggestions.length}>
          <ul className="divide-y divide-border-muted">
            {suggestions.map((e) => (
              <LinkRow
                key={e.id}
                href={`/events/${e.id}`}
                title={e.title}
                line={e.line}
                labels={<Labels credit={e.credit} />}
              />
            ))}
          </ul>
        </Box>
      )}
      {toApprove.length > 0 && (
        <Box title="Closed events to approve" count={toApprove.length}>
          <ul className="divide-y divide-border-muted">
            {toApprove.map((e) => (
              <LinkRow
                key={e.id}
                href={closePage(e.id)}
                title={e.title}
                line={`Closed ${e.closed} by ${e.closedBy} · ${e.approved} approved, ${e.rejected} rejected`}
                labels={<Labels credit={e.credit} />}
              />
            ))}
          </ul>
        </Box>
      )}
      <div>
        {tabs && (
          <UnderlineTabs
            label="Events to close"
            tabs={[
              { value: "mine", label: "Mine", count: mine.length },
              { value: "all", label: "All", count: toClose.length },
            ]}
            value={tab}
            onChange={setTab}
            className="mb-4 border-b border-border-default"
          />
        )}
        <WaitingToClose
          rows={tabs && tab === "mine" ? mine : toClose}
          untitled={tabs}
        />
      </div>
    </div>
  );
}
