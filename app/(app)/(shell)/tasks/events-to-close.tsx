"use client";

import { useState, type ReactNode } from "react";
import { RequirementLabel } from "@/components/requirement-label";
import { DetailsPanel, PanelLink } from "@/components/ui/details-panel";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { cn } from "@/lib/utils";
import type { CreditLabel } from "@/server/closing";

// The Events to close section of Requirements, under Tasks: ended events
// waiting to be closed, the oldest first. A row opens the Close event page:
// in the details panel on tablet and desktop, as its page on phones.

export type EventToCloseRow = {
  id: string;
  title: string;
  /** The member organises or chairs it. */
  mine: boolean;
  /** "Sat, Mar 13" */
  ended: string;
  waitedDays: number;
  overdue: boolean;
  onList: number;
  sentAttendance: number;
  credit: CreditLabel[];
};

export type OpenEventToClose = { id: string; title: string; body: ReactNode };

const LIST = "/tasks";
const openIn = (id: string) => `${LIST}?event=${id}`;
const days = (n: number) =>
  n === 0 ? "under a day" : `${n} ${n === 1 ? "day" : "days"}`;

export function EventsToClose({
  rows,
  tabs,
  panel,
}: {
  rows: EventToCloseRow[];
  /** Can close any event, so Mine and All split the list. */
  tabs: boolean;
  panel?: OpenEventToClose | null;
}) {
  const mine = rows.filter((e) => e.mine);
  const [tab, setTab] = useState<"mine" | "all">(() =>
    // All is first and open, unless the shared link is one of their own.
    panel && rows.some((e) => e.id === panel.id && e.mine) ? "mine" : "all",
  );
  const shown = tabs && tab === "mine" ? mine : rows;
  const at = panel ? shown.findIndex((e) => e.id === panel.id) : -1;
  return (
    <>
      {tabs && (
        <UnderlineTabs
          label="Events to close"
          tabs={[
            { value: "all", label: "All", count: rows.length },
            { value: "mine", label: "Mine", count: mine.length },
          ]}
          value={tab}
          onChange={setTab}
          className="mb-4 border-b border-border-default"
        />
      )}
      <div className="overflow-hidden rounded-md border border-border-default bg-canvas">
        {shown.length === 0 ? (
          <p className="flex min-h-11 items-center px-4 py-3 text-fg-muted">
            No events waiting to be closed.
          </p>
        ) : (
          <ul className="divide-y divide-border-muted">
            {shown.map((e) => (
              <li key={e.id}>
                <PanelLink
                  row={e.id}
                  href={`/events/${e.id}/close`}
                  panelHref={openIn(e.id)}
                  open={e.id === panel?.id}
                  className="flex flex-col gap-1 px-4 py-3 focus-inside hover:bg-control-hover"
                >
                  <span className="font-semibold">{e.title}</span>
                  <span className={cn("text-fg-muted", TYPE.small)}>
                    {[
                      `Ended ${e.ended}`,
                      `waiting ${days(e.waitedDays)}`,
                      `${e.onList} on the list`,
                      e.sentAttendance > 0 &&
                        `${e.sentAttendance} sent attendance`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {(e.overdue || e.credit.length > 0) && (
                    <span className="flex flex-wrap gap-2">
                      {e.overdue && (
                        <StatusLabel variant="danger">Overdue</StatusLabel>
                      )}
                      {e.credit.map((c) => (
                        <RequirementLabel key={c.text} color={c.color}>
                          {c.text}
                        </RequirementLabel>
                      ))}
                    </span>
                  )}
                </PanelLink>
              </li>
            ))}
          </ul>
        )}
      </div>
      {panel && (
        <DetailsPanel
          row={panel.id}
          title={panel.title}
          fullPage={`/events/${panel.id}/close`}
          position={at < 0 ? "" : `${at + 1} of ${shown.length}`}
          previous={at > 0 ? openIn(shown[at - 1]!.id) : null}
          next={
            at >= 0 && at < shown.length - 1 ? openIn(shown[at + 1]!.id) : null
          }
          close={LIST}
        >
          {panel.body}
        </DetailsPanel>
      )}
    </>
  );
}
