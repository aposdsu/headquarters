import type { z } from "zod";
import type { status } from "../../../lib/messages/contract.ts";
import { logFailure } from "./log.ts";

export type Status = z.infer<typeof status>;

/** Asking wakes the chapter's object, so an answer is given again for this long. */
const GOOD_FOR = 5 * 60_000;

/** What this copy of the Worker last learned, and until when it goes by that. */
let known: { status: Status; until: number } = {
  status: { ok: true, pausedUntil: null },
  until: 0,
};

export const pausedStatus = (pausedUntil: number | null): Status => ({
  ok: pausedUntil === null,
  pausedUntil,
});

/** Notes what a refused connection or call has just shown. A pause holds to its end. */
export function learned(status: Status): void {
  known = { status, until: status.pausedUntil ?? Date.now() + GOOD_FOR };
}

/** Something was answered, so whatever was wrong is over: the next to ask finds out. */
export function answered(): void {
  if (!known.status.ok) known = { status: pausedStatus(null), until: 0 };
}

/**
 * Whether the service is up, and until when it's paused. It can be a few
 * minutes old. `ask` answers until when it's paused, or null.
 */
export async function statusNow(
  ask: () => Promise<number | null>,
): Promise<Status> {
  const now = Date.now();
  if (now < known.until) return known.status;
  // First, so that others asking meanwhile don't ask as well.
  known = {
    status:
      known.status.pausedUntil === null ? known.status : pausedStatus(null),
    until: now + GOOD_FOR,
  };
  try {
    learned(pausedStatus(await ask()));
  } catch (error) {
    logFailure("ask for the status", error);
    learned({ ok: false, pausedUntil: null });
  }
  return known.status;
}
