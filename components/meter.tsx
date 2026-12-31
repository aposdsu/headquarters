import { useId, type ReactNode } from "react";
import { InfoButton } from "@/components/ui/info-button";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

// Meter: usage against a limit, on the System page. The name and its status
// label, what the number is, an 8px bar, then the figures and a note. A meter
// that is on pace to pass its limit before it resets, or has used it up, fills
// red; one that couldn't be read has no bar and no figures.

export type MeterProps = {
  name: string;
  /** What the number is and what happens at the limit, under the name. */
  description?: string;
  /** "71.3 of 100 hours" */
  figures: string;
  /** The figures as said aloud: "71.3 of 100". */
  spoken: string;
  used: number;
  limit: number;
  /** When it resets, or on pace to run out. */
  note: ReactNode;
  runsOutEarly?: boolean;
  /** All of a limit that resets is used. */
  limitReached?: boolean;
  /** Past a limit that doesn't reset. */
  overLimit?: boolean;
  /** For a limit that doesn't reset, when nearly all of it is used. */
  nearLimit?: boolean;
  /** Its service takes no more for now, whatever the count is. */
  paused?: boolean;
  /** Its service refuses HQ. */
  notWorking?: boolean;
  /** A small muted line under the row, such as the paid plan's cost. */
  extra?: ReactNode;
};

export function Meter({
  name,
  description,
  figures,
  spoken,
  used,
  limit,
  note,
  runsOutEarly,
  limitReached,
  overLimit,
  nearLimit,
  paused,
  notWorking,
  extra,
}: MeterProps) {
  const percent = limitReached
    ? 100
    : Math.min(100, Math.max(0, (used / limit) * 100));
  const fillsRed = limitReached || runsOutEarly;
  const danger = !paused && (fillsRed || notWorking);
  const attention = paused || (!danger && (overLimit || nearLimit));
  const status = notWorking
    ? "Not working"
    : paused
      ? "Paused"
      : limitReached
        ? "Limit reached"
        : runsOutEarly
          ? "Runs out early"
          : overLimit
            ? "Over the free limit"
            : nearLimit
              ? "Near the limit"
              : "Within limit";
  const descriptionId = useId();
  return (
    <div className="border-t border-border-muted px-4 py-4 first:border-t-0">
      <div className="flex items-center justify-between gap-2">
        <span className={TYPE.itemTitle}>{name}</span>
        <span className="flex items-center gap-1">
          <StatusLabel
            variant={danger ? "danger" : attention ? "attention" : "success"}
          >
            {status}
          </StatusLabel>
          {status === "Runs out early" && (
            <InfoButton term="Runs out early">
              {
                "At this month's pace, the free limit runs out before it resets."
              }
            </InfoButton>
          )}
        </span>
      </div>
      {description && (
        <p id={descriptionId} className={cn("mt-1 text-fg-muted", TYPE.small)}>
          {description}
        </p>
      )}
      <div
        role="meter"
        aria-label={name}
        aria-describedby={description ? descriptionId : undefined}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(used, limit)}
        aria-valuetext={`${name}, ${spoken} used, ${status.toLowerCase()}`}
        className="mt-2.5 h-2 overflow-hidden rounded-full bg-progress-track"
      >
        <div
          className={cn(
            "h-full rounded-full",
            fillsRed && !paused
              ? "bg-progress-fill-danger"
              : "bg-accent-emphasis",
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
            danger && !notWorking && "font-semibold text-danger-fg",
            attention && "font-semibold text-attention-fg",
          )}
        >
          {note}
        </span>
      </div>
      {extra && (
        <div className={cn("mt-1 text-fg-muted", TYPE.small)}>{extra}</div>
      )}
    </div>
  );
}

/** A limit whose number is never read, so there's nothing to try again. */
export function MeterNotChecked({ name }: { name: string }) {
  return (
    <div className="border-t border-border-muted px-4 py-4 first:border-t-0">
      <div className="flex items-center justify-between gap-2">
        <span className={TYPE.itemTitle}>{name}</span>
        <StatusLabel>Not checked</StatusLabel>
      </div>
      <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
        {
          "The app doesn't read this number yet. Cloudflare's dashboard shows it."
        }
      </p>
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
