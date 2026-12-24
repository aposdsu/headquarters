import { Check } from "lucide-react";
import Link from "next/link";
import { AdjustedMarker } from "@/components/adjusted-marker";
import { InfoButton } from "@/components/ui/info-button";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { attendedWords } from "@/lib/attended-words";
import { isBehind } from "@/lib/progress-status";
import { monthDay } from "@/lib/term-changes";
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
  "not-started": "not started",
};

/** The status label a progress row and a progress table show. */
export function ProgressLabel({
  status,
  startsOn,
}: Pick<ProgressRow, "status" | "startsOn">) {
  if (status === "not-started")
    // Placeholder copy, not yet worded by the designer.
    return (
      <StatusLabel>
        {startsOn ? `Starts ${monthDay(startsOn)}` : "Not started"}
      </StatusLabel>
    );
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
  if (r.blockHandCredit) {
    if (!r.hasHandCredit) return `${events}.`;
    // From before it was blocked.
    const upTo = r.cap === null ? "" : `, up to ${amountFigure(r.kind, r.cap)}`;
    return `${events}. What officers added by hand before still counts${upTo}.`;
  }
  const byHand =
    r.cap === null ? "anything" : `up to ${amountFigure(r.kind, r.cap)}`;
  return `${events}, and ${byHand} an officer adds for ${r.name.toLocaleLowerCase()} outside the chapter.`;
}

/**
 * The rows, as `li`s for a box's list. `own` is for the member's own rows,
 * which show what they've signed up for and what's left to; an officer sees
 * only what's waiting to be counted, so they don't chase someone for it.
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
    const waiting = r.waiting;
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
    const behind = isBehind(r.status);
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
            <ProgressLabel status={r.status} startsOn={r.startsOn} />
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
            <Figures r={r} own={own} toSignUp={toSignUp} words={comingWords} />
          ) : (
            <>
              <span className="tabular-nums">
                {fig(r.term)} of {fig(r.target)}
                {(own || waiting > 0) && " done"}
                <Coming words={comingWords} />
              </span>
              {r.status === "met" ? (
                <span className="ml-auto text-fg-muted">
                  Done for this term
                </span>
              ) : own ? (
                <ToSignUp r={r} left={toSignUp} />
              ) : r.neededByNow === null ? null : (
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
                    {fig(r.neededByNow)} needed by now
                  </span>
                  <InfoButton term="needed by now">
                    {
                      "Where you'd be if you spread this term's required amount evenly from the day requirements start to the term's last day."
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

/** What a percentage target still asks, in events, once requirements start. */
export function neededWords(r: {
  target: number | null;
  term: number;
  status: ProgressStatus;
  attendance?: Attendance;
}): string {
  // Placeholder copy, not yet worded by the designer.
  if (r.status === "not-started") return "Requirements haven't started";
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
  if (r.status === "not-started") return WORDS[r.status];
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
      {" · "}
      <span className="inline-block">{w}</span>
    </span>
  ));
}

/**
 * What's left to sign up for on the member's own row, as the way to do it: a
 * link to the events that give the credit, or, behind with enough signed up,
 * to those sign-ups, since going to them is what's left.
 */
function ToSignUp({ r, left }: { r: ProgressRow; left: number }) {
  const behind = isBehind(r.status);
  const figure = r.attendance ? String(left) : amountFigure(r.kind, left);
  const words =
    left > 0 ? `${figure} more to sign up for` : "Signed up for enough";
  if (left === 0 && !behind) {
    return <span className="ml-auto text-fg-muted">{words}</span>;
  }
  return (
    <Link
      href={
        left > 0
          ? `/events?credit=${r.requirementId}`
          : "/events?show=signed-up"
      }
      prefetch={false}
      aria-label={`${words}, ${r.name}`}
      className={cn(
        "relative ml-auto tabular-nums before:absolute before:inset-x-0 before:-inset-y-3 lg:before:hidden",
        behind && left > 0
          ? "font-semibold text-danger-fg underline"
          : behind
            ? "text-link underline"
            : "text-link hover:underline",
      )}
    >
      {words}
    </Link>
  );
}

/** The bottom line for a percentage requirement, and for any required 0. */
function Figures({
  r,
  own,
  toSignUp,
  words,
}: {
  r: ProgressRow;
  own: boolean;
  toSignUp: number;
  /** What's waiting to be counted and signed up for. */
  words: string[];
}) {
  const a = r.attendance;
  const fig = (n: number) => amountFigure(r.kind, n);
  const zero = a ? a.percent === 0 : r.target === 0;
  const required = a ? "0% required" : "0 required";
  const muted = own ? "text-fg-muted" : undefined;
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
      ) : r.status === "not-started" ? (
        <span className="ml-auto text-fg-muted">{neededWords(r)}</span>
      ) : a!.total === 0 || (a!.soFar && r.status !== "cant-meet") ? (
        <span className="ml-auto text-fg-muted tabular-nums">
          {a!.percent}% required
        </span>
      ) : own && r.status !== "cant-meet" ? (
        <ToSignUp r={r} left={toSignUp} />
      ) : (
        <span
          className={cn(
            "ml-auto tabular-nums",
            isBehind(r.status)
              ? "font-semibold text-danger-fg"
              : "text-fg-muted",
          )}
        >
          {neededWords(r)}
        </span>
      )}
    </>
  );
}

/**
 * "3 on pace · 1 behind", or null when nothing has a required amount. Until
 * the term's requirements start, "1 on pace · 3 not started".
 */
export function ProgressSummary({ rows }: { rows: ProgressRow[] }) {
  const behind = rows.filter((r) => isBehind(r.status)).length;
  const onPace = rows.filter(
    (r) => r.status === "on-pace" || r.status === "met",
  ).length;
  const notStarted = rows.filter((r) => r.status === "not-started").length;
  if (behind + onPace + notStarted === 0) return null;
  return (
    <>
      {onPace > 0 && `${onPace} on pace`}
      {onPace > 0 && behind > 0 && " · "}
      {behind > 0 && (
        <span className="font-semibold text-danger-fg">{behind} behind</span>
      )}
      {onPace > 0 && notStarted > 0 && " · "}
      {notStarted > 0 && `${notStarted} not started`}
    </>
  );
}
