// A current term that today falls inside, for tests that don't pin the clock.
// Grants, holdings and permissions count only from a term's first day to its
// last, so a test with written-out term dates starts failing once they pass.
// Tests that need particular dates pin the clock instead (server/clock.ts).
import { now } from "../../server/clock.ts";

const DAY = 24 * 60 * 60 * 1000;

/** Values to insert as the current term: 60 days either side of today. */
export function currentTestTerm() {
  const date = (days: number) =>
    new Date(now().getTime() + days * DAY).toISOString().slice(0, 10);
  return {
    name: "This term",
    startsOn: date(-60),
    endsOn: date(60),
    isCurrent: true,
  };
}
