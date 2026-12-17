import { Check } from "lucide-react";
import { AdjustedMarker } from "@/components/adjusted-marker";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { ProgressRow, ProgressStatus } from "@/server/progress";
import { amountFigure } from "./figures";

// Progress rows: one per requirement, with its status, a bar and the
// figures. The same rows show on Home, Requirements and a member's profile.

export const OWES_NOTHING = "You don't owe any requirements this term.";

const WORDS: Record<ProgressStatus, string> = {
  "on-pace": "on pace",
  behind: "behind",
  met: "met",
  counter: "",
};

/** The status label a progress row and a progress table show. */
export function ProgressLabel({ status }: { status: ProgressStatus }) {
  if (status === "on-pace")
    return <StatusLabel variant="success">On pace</StatusLabel>;
  if (status === "behind")
    return <StatusLabel variant="danger">Behind</StatusLabel>;
  if (status === "met")
    return (
      <StatusLabel variant="done">
        <span className="inline-flex items-center gap-1">
          <Check aria-hidden className="size-3" />
          Met
        </span>
      </StatusLabel>
    );
  return null;
}

/**
 * The rows, as `li`s for a box's list. `own` is for the member's own rows,
 * whose figures read "9h of 15h done".
 */
export function ProgressRows({
  rows,
  own,
}: {
  rows: ProgressRow[];
  own: boolean;
}) {
  return rows.map((r) => {
    const fig = (n: number) => amountFigure(r.kind, n);
    const pct =
      r.target === null
        ? 0
        : r.target === 0
          ? 100
          : Math.min(100, Math.round((r.term / r.target) * 100));
    return (
      <li
        key={r.requirementId}
        className="border-border-muted px-4 py-3 not-first:border-t"
      >
        <div className="flex items-center gap-2">
          <span className="min-w-0">
            <span className={TYPE.itemTitle}>{r.name}</span>
            {r.adjusted && <AdjustedMarker />}
          </span>
          <span className="ml-auto">
            <ProgressLabel status={r.status} />
          </span>
        </div>
        {r.target !== null && (
          <div
            role="img"
            aria-label={`${pct}%, ${WORDS[r.status]}`}
            className="mt-2.5 mb-2 h-2 overflow-hidden rounded-full bg-progress-track"
          >
            <div
              className={cn(
                "h-full rounded-full",
                r.status === "behind"
                  ? "bg-progress-fill-danger"
                  : "bg-progress-fill",
              )}
              style={{ width: `${pct}%` }}
            />
          </div>
        )}
        <div
          className={cn(
            "flex flex-wrap justify-between gap-x-2",
            r.target === null && "mt-1",
            TYPE.small,
          )}
        >
          {r.target === null ? (
            <span>{fig(r.term)} this term</span>
          ) : (
            <>
              <span className="tabular-nums">
                {fig(r.term)} of {fig(r.target)}
                {own && " done"}
              </span>
              {r.status === "met" ? (
                <span className="ml-auto text-fg-muted">
                  Done for this term
                </span>
              ) : (
                // Placeholder copy while behind, not yet worded by the
                // designer: "Needs 7 of the 8 left" needs the events still
                // to come, which aren't counted yet.
                <span
                  className={cn(
                    "ml-auto tabular-nums",
                    r.status === "behind"
                      ? "font-semibold text-danger-fg"
                      : "text-fg-muted",
                  )}
                >
                  {fig(r.neededByNow ?? 0)} needed by now
                </span>
              )}
            </>
          )}
        </div>
        {/* This year and all time are plain totals: a required amount is set
            for a term, so they have nothing to be measured against. When "All
            time" wraps to its own line, its "·" slides into the clipped
            margin, so no line starts with one. */}
        <p
          className={cn(
            "mt-1 overflow-hidden text-fg-muted tabular-nums",
            TYPE.small,
          )}
        >
          <span className="flex flex-wrap">
            <span className="pr-4 whitespace-nowrap">
              This year {fig(r.year)}
            </span>
            <span className="spoken-pause -ml-4 whitespace-nowrap">
              <span aria-hidden className="inline-block w-4 text-center">
                {" · "}
              </span>
              All time {fig(r.allTime)}
            </span>
          </span>
        </p>
      </li>
    );
  });
}

/** "3 on pace · 1 behind", or null when nothing has a required amount. */
export function ProgressSummary({ rows }: { rows: ProgressRow[] }) {
  const behind = rows.filter((r) => r.status === "behind").length;
  const onPace = rows.filter(
    (r) => r.status === "on-pace" || r.status === "met",
  ).length;
  if (behind + onPace === 0) return null;
  return (
    <>
      {onPace > 0 && `${onPace} on pace`}
      {onPace > 0 && behind > 0 && " · "}
      {behind > 0 && (
        <span className="font-semibold text-danger-fg">{behind} behind</span>
      )}
    </>
  );
}
