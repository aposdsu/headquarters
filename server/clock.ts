// The one place server code reads the current time, so tests can pin it
// and a countdown such as "3 days left" doesn't change mid-test. Times are
// stored in UTC; Date is always UTC underneath, and screens convert to the
// chapter's time zone.

let pinned: number | null = null;

export function now(): Date {
  return new Date(pinned ?? Date.now());
}

/**
 * The computer's own time, which `pinClock` doesn't hold. Right only for a time
 * that code outside HQ checks against its own clock, such as a signature's.
 */
export function realNow(): Date {
  return new Date();
}

/** Waits `ms`, or not at all while a test holds the clock still. */
export function pause(ms: number): Promise<void> {
  if (pinned !== null) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function pinClock(date: Date): void {
  if (process.env.NODE_ENV === "production") {
    throw new Error("The clock can't be pinned in production.");
  }
  pinned = date.getTime();
}

export function unpinClock(): void {
  pinned = null;
}
