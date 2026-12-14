import { formatDuration } from "@/lib/duration";
import type { Kind, Requirement } from "@/server/requirements";

// DESIGN.md › Requirements, credit and tasks › How figures are written.

export const KIND_WORDS: Record<Kind, string> = {
  hours: "Hours",
  count: "Count",
  percentage: "Percentage of events",
  counter: "Counter only",
};

/** A cap in the requirement's unit: "5h", "1h 30m", "6". */
export function capFigure(kind: Kind, cap: number): string {
  return kind === "hours" ? formatDuration(cap) : String(cap);
}

/** The phone row's second line, or null when there's nothing to say. */
export function outsideCreditLine(r: Requirement): string | null {
  if (r.blockHandCredit) return "Hand entry off";
  if (r.cap === null) return null;
  return `Up to ${capFigure(r.kind, r.cap)} from outside events`;
}
