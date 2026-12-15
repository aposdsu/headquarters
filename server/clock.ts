// The one place server code reads the current time, so tests can pin it
// and a countdown such as "3 days left" doesn't change mid-test. Times are
// stored in UTC; Date is always UTC underneath, and screens convert to the
// chapter's time zone.

let pinned: number | null = null;

export function now(): Date {
  return new Date(pinned ?? Date.now());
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
