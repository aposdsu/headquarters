"use client";

import { DownloadCsvButton } from "@/components/download-csv-button";
import { SkeletonRows } from "@/components/ui/skeleton";
import type { Pace } from "@/lib/progress-status";
import type { RequirementTotals } from "@/server/progress";
import type { Kind } from "@/server/requirements";
import { TotalsBox } from "../../money/totals";
import { useTotalsChoice } from "./totals-choice";
import { downloadProgress } from "../actions";
import { amountFigure } from "../figures";

// The box beside a requirement's Progress and Credit tabs: how many members
// are behind, on pace and met, and this week's credit or the events so far.
// Download CSV exports the progress table, with the filters it's given.

export type TableFilters = {
  search?: string;
  pace?: Pace;
  accountTypeId?: string;
};

export function RequirementTotalsBox({
  requirement: r,
  termId,
  termName,
  totals,
  canDownload,
  filters,
}: {
  requirement: { id: string; kind: Kind };
  termId: string;
  termName: string;
  totals: RequirementTotals;
  /** Download CSV is only drawn for someone who may. */
  canDownload: boolean;
  filters?: TableFilters;
}) {
  const behind = totals.cantMeet
    ? `${totals.behind}, ${totals.cantMeet} can't meet`
    : String(totals.behind);
  return (
    <TotalsBox
      id="requirement-totals"
      title={termName}
      rows={[
        { name: "Members", figure: String(totals.members) },
        { name: "Behind", figure: behind, danger: totals.behind > 0 },
        { name: "On pace", figure: String(totals.onPace) },
        { name: "Met", figure: String(totals.met) },
        totals.eventsSoFar
          ? {
              name: "Events so far",
              figure:
                totals.eventsSoFar.total === 0
                  ? "None yet"
                  : `${totals.eventsSoFar.done} of ${totals.eventsSoFar.total}`,
            }
          : {
              name: "Credit this week",
              figure: amountFigure(r.kind, totals.creditThisWeek),
            },
      ]}
    >
      {canDownload && (
        <div className="border-t border-border-muted p-4">
          <DownloadCsvButton
            label="Download CSV"
            className="w-full"
            download={() =>
              downloadProgress({
                requirementId: r.id,
                termId,
                ...filters,
                accountTypeId: filters?.accountTypeId || undefined,
              })
            }
          />
        </div>
      )}
    </TotalsBox>
  );
}

/** The box while its figures load, so the table doesn't move when they arrive. */
export function TotalsBoxLoading({ title }: { title: string }) {
  return (
    <section
      aria-busy
      aria-label={title}
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <div className="h-11 border-b border-border-default bg-canvas-subtle" />
      <SkeletonRows widths={[50, 40, 55, 35, 60]} />
    </section>
  );
}

/** Download CSV in the table's own row, while the totals column is hidden. */
export function HiddenTotalsDownload({
  requirement: r,
  termId,
  canDownload,
}: {
  requirement: { id: string };
  termId: string;
  canDownload: boolean;
}) {
  const { hidden } = useTotalsChoice();
  if (!hidden || !canDownload) return null;
  return (
    <DownloadCsvButton
      download={() => downloadProgress({ requirementId: r.id, termId })}
    />
  );
}
