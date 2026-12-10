// The one place server code reads the current time, so tests can pin it
// (docs/adr/0014: fixed time). Times are stored in UTC; Date is always UTC
// underneath, and screens convert to the chapter's time zone.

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
