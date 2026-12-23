import { describe, expect, it } from "vitest";
import { monthDays } from "@/lib/calendar-steps.ts";
import { entriesFor, periodFor } from "@/server/calendar-period.ts";

const LA = "America/Los_Angeles";
const loaded = (view: "day" | "week" | "month", date: string) => {
  const { from, to } = entriesFor(view, date, LA);
  return [new Date(from).toISOString(), new Date(to).toISOString()];
};

describe("the entries a view loads", () => {
  it("are the three weeks around a day, by the chapter's clock either side of a clock change", () => {
    // Clocks go forward on Sunday, March 10.
    expect(loaded("day", "2030-03-06")).toEqual([
      "2030-02-24T08:00:00.000Z",
      "2030-03-17T07:00:00.000Z",
    ]);
  });

  it("are the months either side, with every day their grids draw", () => {
    expect(loaded("month", "2030-03-14")).toEqual([
      "2030-01-27T08:00:00.000Z",
      "2030-05-05T07:00:00.000Z",
    ]);
  });

  it("are only the week itself in Week, which has no swipe", () => {
    const { from, to } = periodFor("week", "2030-03-06", LA);
    expect(loaded("week", "2030-03-06")).toEqual([
      new Date(from).toISOString(),
      new Date(to).toISOString(),
    ]);
  });
});

it.each([
  ["2030-02-10", 35, "2030-01-27", "2030-03-02"],
  ["2030-03-14", 42, "2030-02-24", "2030-04-06"],
])("Month draws whole weeks for %s", (date, count, first, last) => {
  const days = monthDays(date);
  expect([days.length, days[0], days.at(-1)]).toEqual([count, first, last]);
});
