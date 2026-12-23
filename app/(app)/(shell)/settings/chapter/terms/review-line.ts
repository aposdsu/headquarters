import { formatChapterTime } from "@/server/chapter-time";
import type { ReviewRow } from "@/server/term-review";

const day = (at: Date, timeZone: string) =>
  formatChapterTime(at, timeZone, "MMM d");

/** How a term's review stands, on the term's own page. */
export function reviewLine(row: ReviewRow, timeZone: string): string {
  if (row.state === "left-alone") {
    return row.past ? "Nothing carried over" : "Nothing carries over";
  }
  if (row.startedAt) return `Started ${day(row.startedAt, timeZone)}`;
  if (!row.reviewed) return "Not reviewed yet";
  return `Reviewed by ${row.reviewed.by ?? "someone"}, ${day(row.reviewed.at, timeZone)}`;
}

/** The same in the list of terms, only for one that hasn't started. */
export function listLine(
  row: ReviewRow | undefined,
  timeZone: string,
): string | null {
  if (row?.state !== "waiting") return null;
  return row.reviewed
    ? `Reviewed ${day(row.reviewed.at, timeZone)}`
    : "Not reviewed yet";
}
