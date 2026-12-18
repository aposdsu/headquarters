import { Check } from "lucide-react";
import { AdjustedMarker } from "@/components/adjusted-marker";
import { InfoButton } from "@/components/ui/info-button";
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

// The signed-up segment's stripes: fg-muted at 60%, 2px wide every 5px at
// 135 degrees, over the bar's track.
const HATCH =
  "repeating-linear-gradient(135deg, color-mix(in srgb, var(--color-fg-muted) 60%, transparent) 0 2px, transparent 2px 5px)";

/** "Counts: events that give Service credit, and up to 5h …", for Requirements. */
export function countsLine(r: ProgressRow): string {
  const events = `Counts: events that give ${r.name} credit`;
  if (r.blockHandCredit) return `${events}.`;
  if (r.cap !== null) {
    return `${events}, and up to ${amountFigure(r.kind, r.cap)} an officer adds for ${r.name} outside the chapter.`;
  }
  // Placeholder copy, not yet worded by the designer: what counts when hand
  // credit has no cap.
  return `${events}, and any an officer adds for ${r.name} outside the chapter.`;
}

/**
 * The rows, as `li`s for a box's list. `own` is for the member's own rows,
 * whose figures read "9h of 15h done" and show what they've signed up for;
 * `counts` adds the line saying what counts under each (Requirements only).
 */
export function ProgressRows({
  rows,
  own,
  counts = false,
}: {
  rows: ProgressRow[];
  own: boolean;
  counts?: boolean;
}) {
  return rows.map((r) => {
    const fig = (n: number) => amountFigure(r.kind, n);
    const share = (n: number) =>
      r.target === null
        ? 0
        : r.target === 0
          ? 100
          : Math.min(100, Math.round((n / r.target) * 100));
    const pct = share(r.term);
    const signed = own ? r.signedUp : 0;
    // Together the done part and the signed-up part never pass the bar's end.
    const signedPct = Math.min(100 - pct, share(r.term + signed) - pct);
    // What's left to sign up for to be on pace, on the member's own rows.
    const toSignUp = Math.max(0, (r.neededByNow ?? 0) - r.term - signed);
    const behind = r.status === "behind";
    return (
      <li
        key={r.requirementId}
        // So a notification about the member's own credit can open at it.
        id={own ? `requirement-${r.requirementId}` : undefined}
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
            aria-label={`${pct}%, ${WORDS[r.status]}${signed ? `, ${fig(signed)} signed up` : ""}`}
            className="mt-2.5 mb-2 flex h-2 overflow-hidden rounded-full bg-progress-track"
          >
            <div
              className={cn(
                "h-full rounded-full",
                signedPct > 0 && "rounded-r-none",
                behind ? "bg-progress-fill-danger" : "bg-progress-fill",
              )}
              style={{ width: `${pct}%` }}
            />
            {signedPct > 0 && (
              <div
                className="h-full rounded-r-full"
                style={{ width: `${signedPct}%`, backgroundImage: HATCH }}
              />
            )}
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
                {signed > 0 && (
                  <span className="text-fg-muted">
                    {" "}
                    · {fig(signed)} signed up
                  </span>
                )}
              </span>
              {r.status === "met" ? (
                <span className="ml-auto text-fg-muted">
                  Done for this term
                </span>
              ) : own ? (
                <span
                  className={cn(
                    "ml-auto tabular-nums",
                    behind && toSignUp > 0
                      ? "font-semibold text-danger-fg"
                      : "text-fg-muted",
                  )}
                >
                  {toSignUp > 0
                    ? `${fig(toSignUp)} more to sign up for`
                    : "Signed up for enough"}
                </span>
              ) : (
                // Placeholder copy while behind, not yet worded by the
                // designer: "Needs 7 of the 8 left" needs the events still
                // to come, which aren't counted yet.
                <span className="-my-1 ml-auto flex items-center gap-1">
                  <span
                    className={cn(
                      "tabular-nums",
                      behind ? "font-semibold text-danger-fg" : "text-fg-muted",
                    )}
                  >
                    {fig(r.neededByNow ?? 0)} needed by now
                  </span>
                  <InfoButton term="needed by now">
                    {
                      "Where you'd be if you spread this term's required amount evenly over the term."
                    }
                  </InfoButton>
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
        {counts && (
          <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
            {countsLine(r)}
          </p>
        )}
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
