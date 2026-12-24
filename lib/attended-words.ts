import type { Attendance, ProgressStatus } from "../server/progress.ts";

/**
 * What a percentage requirement's row says has been attended, over the whole
 * term or so far. Never "0 of 0".
 */
export function attendedWords(r: {
  term: number;
  status: ProgressStatus;
  attendance?: Attendance;
}): string {
  const a = r.attendance!;
  // Requirements that never started count none, though the term had some.
  if (a.total === 0 && a.ended && r.status !== "not-started")
    return "No events this term";
  if (a.soFar) {
    return a.done === 0
      ? "None so far"
      : `${r.term} of ${a.done} so far (${Math.round((r.term / a.done) * 100)}%)`;
  }
  return a.total === 0 ? "No events yet" : `${r.term} of ${a.total} attended`;
}
