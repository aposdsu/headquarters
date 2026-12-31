import type { ProgressStatus } from "../server/progress.ts";

/**
 * Whether a status counts as behind wherever members behind are counted or
 * listed: someone who can no longer meet a requirement is behind on it, and
 * worse.
 */
export const isBehind = (status: ProgressStatus) =>
  status === "behind" || status === "cant-meet";

/** The Pace filter's choices; empty is everyone. */
export type Pace =
  "" | "behind" | "on-pace" | "met" | "cant-meet" | "not-started";

/** Whether the Pace filter keeps a status. Behind keeps everyone "6 behind" counts. */
export const inPace = (status: ProgressStatus, pace: Pace) =>
  !pace || (pace === "behind" ? isBehind(status) : status === pace);
