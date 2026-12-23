import { expect, it } from "vitest";
import { termWeek } from "../../lib/term-dates.ts";

// "Week 7 of 16", on Home and in Reports.

// A Tuesday to a Friday: 116 days, so 17 weeks with the last one short.
const term = { startsOn: "2027-01-19", endsOn: "2027-05-14" };

it.each([
  ["the first day", "2027-01-19", 1],
  ["the last day of the first week", "2027-01-25", 1],
  ["the first day of the second", "2027-01-26", 2],
  ["a day after the clocks change", "2027-03-16", 9],
  ["the last day", "2027-05-14", 17],
])("counts %s", (_, day, number) => {
  expect(termWeek(term, day)).toEqual({ number, of: 17 });
});

it("has no week for a day outside the term", () => {
  expect(termWeek(term, "2027-01-18")).toBeNull();
  expect(termWeek(term, "2027-05-15")).toBeNull();
});
