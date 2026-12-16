import type { ReactNode } from "react";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

// Meter: usage against a limit, on the System page. The name and its status
// label, an 8px bar, then the figures and a note. A meter that is on pace to
// pass its limit before it resets fills red; one that couldn't be read has no
// bar and no figures.

export type MeterProps = {
  name: string;
  /** "71.3 of 100 hours" */
  figures: string;
  /** The figures as said aloud: "71.3 of 100". */
  spoken: string;
  used: number;
  limit: number;
  /** When it resets, or on pace to run out. */
  note: ReactNode;
  runsOutEarly?: boolean;
  /** For a limit that doesn't reset, when nearly all of it is used. */
  nearLimit?: boolean;
  /** A small muted line under the row, such as the paid plan's cost. */
  extra?: ReactNode;
};

export function Meter({
  name,
  figures,
  spoken,
  used,
  limit,
  note,
  runsOutEarly,
  nearLimit,
  extra,
}: MeterProps) {
  const percent = Math.min(100, Math.max(0, (used / limit) * 100));
  return (
    <div className="border-t border-border-muted px-4 py-4 first:border-t-0">
      <div className="flex items-center justify-between gap-2">
        <span className={TYPE.itemTitle}>{name}</span>
        {runsOutEarly ? (
          <StatusLabel variant="danger">Runs out early</StatusLabel>
        ) : nearLimit ? (
          <StatusLabel variant="attention">Near the limit</StatusLabel>
        ) : (
          <StatusLabel variant="success">Within limit</StatusLabel>
        )}
      </div>
      <div
        role="meter"
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(used, limit)}
        aria-valuetext={`${name}, ${spoken} used, ${runsOutEarly ? "runs out early" : nearLimit ? "near the limit" : "within limit"}`}
        className="mt-2 h-2 overflow-hidden rounded-full bg-progress-track"
      >
        <div
          className={cn(
            "h-full rounded-full",
            runsOutEarly ? "bg-progress-fill-danger" : "bg-accent-emphasis",
          )}
          style={{ width: `${percent}%` }}
        />
      </div>
      <div
        className={cn(
          "mt-2 flex flex-wrap justify-between gap-x-4 text-fg-muted",
          TYPE.small,
        )}
      >
        <span className="tabular-nums">{figures}</span>
        <span
          className={cn(
            runsOutEarly && "font-semibold text-danger-fg",
            nearLimit && "font-semibold text-attention-fg",
          )}
        >
          {note}
        </span>
      </div>
      {extra && <p className={cn("mt-1 text-fg-muted", TYPE.small)}>{extra}</p>}
    </div>
  );
}

/** A meter whose service didn't answer: no figures, and a way to try again. */
export function MeterUnreadable({
  name,
  service,
  action,
}: {
  name: string;
  service: string;
  action: ReactNode;
}) {
  return (
    <div className="border-t border-border-muted px-4 py-4 first:border-t-0">
      <div className="flex items-center justify-between gap-2">
        <span className={TYPE.itemTitle}>{name}</span>
        <StatusLabel>{"Couldn't read"}</StatusLabel>
      </div>
      <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
        {`${service} didn't answer. The rest of this page still works.`}
      </p>
      <div className="mt-2">{action}</div>
    </div>
  );
}
