// Background work runs only at :00, :15, :30 and :45, so jobs in the same slot
// share one wake of the database, which keeps Neon's free awake hours down. A reminder rounds to the
// slot before it's due, so it's never late; a deadline to the slot after, so
// something like a waiting-list hold never ends early.

const SLOT_MS = 15 * 60 * 1000;

export type Timing = "reminder" | "deadline";

export function slotFor(timing: Timing, due: Date): Date {
  const round = timing === "reminder" ? Math.floor : Math.ceil;
  return new Date(round(due.getTime() / SLOT_MS) * SLOT_MS);
}
