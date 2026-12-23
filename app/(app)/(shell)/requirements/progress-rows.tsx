import { Check } from "lucide-react";
import { AdjustedMarker } from "@/components/adjusted-marker";
import { InfoButton } from "@/components/ui/info-button";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { attendedWords } from "@/lib/attended-words";
import { cn } from "@/lib/utils";
import type {
  Attendance,
  ProgressRow,
  ProgressStatus,
} from "@/server/progress";
import { amountFigure } from "./figures";

// Progress rows: one per requirement, with its status, a bar and the
// figures. The same rows show on Home, Requirements and a member's profile.

export const OWES_NOTHING = "You don't owe any requirements this term.";

const WORDS: Record<ProgressStatus, string> = {
  "on-pace": "on pace",
  behind: "behind",
  "cant-meet": "can't meet",
  met: "met",
  counter: "",
};

/** The status label a progress row and a progress table show. */
export function ProgressLabel({ status }: { status: ProgressStatus }) {
  if (status === "on-pace")
    return <StatusLabel variant="success">On pace</StatusLabel>;
  if (status === "behind")
    return <StatusLabel variant="danger">Behind</StatusLabel>;
  if (status === "cant-meet")
    return <StatusLabel variant="danger">Can&apos;t meet</StatusLabel>;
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
  if (r.kind === "percentage") {
    return `Counts: ${r.name.toLocaleLowerCase()} you attend. Excused meetings are left out.`;
  }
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
    // A percentage requirement's figures are events, not percentages.
    const count = (n: number) => (r.attendance ? String(n) : fig(n));
    const share = (n: number) =>
      r.target === null
        ? 0
        : r.target === 0
          ? 100
          : Math.min(100, Math.round((n / r.target) * 100));
    const noEvents = r.attendance?.total === 0 && r.status !== "met";
    const pct = noEvents ? 0 : share(r.term);
    // Not counted yet: events over but not closed, then ones still to come.
    const waiting = own ? r.waiting : 0;
    const signed = own ? r.signedUp : 0;
    const coming = waiting + signed;
    const comingWords = [
      waiting > 0 && `${count(waiting)} waiting to be counted`,
      signed > 0 && `${count(signed)} signed up`,
    ].filter((w) => w !== false);
    // Together the done part and the coming part never pass the bar's end.
    const signedPct = Math.min(100 - pct, share(r.term + coming) - pct);
    // What's left to sign up for to finish the whole term's amount, on the
    // member's own rows. Against today's pace instead, someone on pace with
    // nothing signed up would read that they've signed up for enough.
    const toSignUp = Math.max(0, stillNeeded(r) - coming);
    const behind = r.status === "behind" || r.status === "cant-meet";
    const attendance = r.attendance;
    // A required 0 reads as such, never "of 0".
    const zero = attendance ? attendance.percent === 0 : r.target === 0;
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
            aria-label={`${pct}%, ${[barWords(r), ...comingWords].join(", ")}`}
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
          ) : attendance || zero ? (
            <Figures r={r} own={own} coming={coming} words={comingWords} />
          ) : (
            <>
              <span className="tabular-nums">
                {fig(r.term)} of {fig(r.target)}
                {own && " done"}
                <Coming words={comingWords} />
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
              This year{" "}
              {attendance?.yearTotal === 0 ? "no events" : count(r.year)}
              {attendance && attendance.yearTotal > 0
                ? ` of ${attendance.yearTotal} attended`
                : null}
            </span>
            <span className="spoken-pause -ml-4 whitespace-nowrap">
              <span aria-hidden className="inline-block w-4 text-center">
                {" · "}
              </span>
              All time{" "}
              {attendance?.allTimeTotal === 0 ? "no events" : count(r.allTime)}
              {attendance && attendance.allTimeTotal > 0
                ? ` of ${attendance.allTimeTotal}`
                : null}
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

/** The events a percentage requirement still asks for. */
export const stillNeeded = (r: { target: number | null; term: number }) =>
  Math.max(0, (r.target ?? 0) - r.term);

/** What a percentage target still asks, in events. */
export function neededWords(r: {
  target: number | null;
  term: number;
  status: ProgressStatus;
  attendance?: Attendance;
}): string {
  const need = stillNeeded(r);
  const left = r.attendance?.left ?? 0;
  return r.status === "cant-meet"
    ? `Needs ${need}, only ${left} left`
    : `Needs ${need} of the ${left} left`;
}

/** The bar's accessible name, after its percentage. */
function barWords(r: ProgressRow): string {
  const a = r.attendance;
  if (a ? a.percent === 0 : r.target === 0) return "met, 0 required";
  if (a && a.total === 0) {
    const none = a.ended
      ? "no events this term"
      : a.soFar
        ? "none so far"
        : "no events yet";
    return `${WORDS[r.status]}, ${none}`;
  }
  if (a?.soFar && a.done === 0) return `${WORDS[r.status]}, none so far`;
  if (!a || r.status === "met") return WORDS[r.status];
  if (a.done === 0) return `${WORDS[r.status]}, ${barNeed(r)}`;
  return barNeed(r);
}

function barNeed(r: ProgressRow): string {
  const need = neededWords(r);
  return need.charAt(0).toLocaleLowerCase() + need.slice(1);
}

/**
 * " · 3h waiting to be counted · 2h signed up", after what's done. Too long
 * for one line, it breaks after a "·" and never inside a part.
 */
function Coming({ words }: { words: string[] }) {
  return words.map((w) => (
    <span key={w} className="text-fg-muted">
      <span className="whitespace-nowrap">{" · "}</span>
      <span className="inline-block">{w}</span>
    </span>
  ));
}

/** The bottom line for a percentage requirement, and for any required 0. */
function Figures({
  r,
  own,
  coming,
  words,
}: {
  r: ProgressRow;
  own: boolean;
  /** Events waiting to be counted and signed up for. */
  coming: number;
  words: string[];
}) {
  const a = r.attendance;
  const fig = (n: number) => amountFigure(r.kind, n);
  const zero = a ? a.percent === 0 : r.target === 0;
  const required = a ? "0% required" : "0 required";
  const muted = own ? "text-fg-muted" : undefined;
  const behind = r.status === "behind" || r.status === "cant-meet";
  let done: React.ReactNode;
  if (zero) {
    done =
      r.term === 0 ? (
        required
      ) : (
        <>
          {a ? r.term : fig(r.term)}
          {a
            ? ` of ${a.total} attended`
            : r.kind === "count"
              ? " events done"
              : " done"}
          <span className={muted}> · {required}</span>
        </>
      );
  } else {
    done = attendedWords(r);
  }
  // What's still to sign up for, on the member's own rows before any event
  // is done.
  const unstarted = own && !!a && a.done === 0 && a.total > 0 && !a.soFar;
  const toSignUp = Math.max(0, stillNeeded(r) - coming);
  return (
    <>
      <span className="tabular-nums">
        {done}
        {!!a?.excused && (
          <span className="text-fg-muted"> · {a.excused} excused</span>
        )}
        {!zero && <Coming words={words} />}
      </span>
      {r.status === "met" ? (
        <span className="ml-auto text-fg-muted">Done for this term</span>
      ) : a!.total === 0 || (a!.soFar && r.status !== "cant-meet") ? (
        <span className="ml-auto text-fg-muted tabular-nums">
          {a!.percent}% required
        </span>
      ) : (
        <span
          className={cn(
            "ml-auto tabular-nums",
            behind && !(unstarted && toSignUp === 0)
              ? "font-semibold text-danger-fg"
              : "text-fg-muted",
          )}
        >
          {!unstarted
            ? neededWords(r)
            : toSignUp > 0
              ? `${toSignUp} more to sign up for`
              : "Signed up for enough"}
        </span>
      )}
    </>
  );
}

/** "3 on pace · 1 behind", or null when nothing has a required amount. */
export function ProgressSummary({ rows }: { rows: ProgressRow[] }) {
  const behind = rows.filter(
    (r) => r.status === "behind" || r.status === "cant-meet",
  ).length;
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
