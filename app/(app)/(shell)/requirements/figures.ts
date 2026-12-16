import { formatDuration } from "@/lib/duration";
import type { Kind, Requirement } from "@/server/requirements";

// How requirement figures are written: hours as "15h" or "12h 30m" (never
// decimals), counts as "6", percentages as "75%".

export const KIND_WORDS: Record<Kind, string> = {
  hours: "Hours",
  count: "Count",
  percentage: "Percentage of events",
  counter: "Counter only",
};

/** An amount in the requirement's unit: "5h", "1h 30m", "6", "75%". */
export function amountFigure(kind: Kind, amount: number): string {
  if (kind === "hours") return formatDuration(amount);
  return kind === "percentage" ? `${amount}%` : String(amount);
}

/** A cap or credit in the requirement's unit: "5h", "1h 30m", "6". */
export function capFigure(kind: Kind, cap: number): string {
  return kind === "hours" ? formatDuration(cap) : String(cap);
}

/** An amount as its field shows it: "15h 30m", "6", "75". */
export function amountText(kind: Kind, amount: number): string {
  return kind === "hours" ? formatDuration(amount) : String(amount);
}

/** The phone row's second line, or null when there's nothing to say. */
export function outsideCreditLine(r: Requirement): string | null {
  if (r.blockHandCredit) return "Hand entry off";
  if (r.cap === null) return null;
  return `Up to ${amountFigure(r.kind, r.cap)} from outside events`;
}

/** "Mar 2", in the chapter's time zone. */
export function dayFigure(date: Date, timeZone: string): string {
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone,
  });
}
