import type { ProgressStatus } from "../server/progress.ts";

/**
 * Whether a status counts as behind wherever members behind are counted or
 * listed: someone who can no longer meet a requirement is behind on it, and
 * worse.
 */
export const isBehind = (status: ProgressStatus) =>
  status === "behind" || status === "cant-meet";
