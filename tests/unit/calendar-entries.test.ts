import { describe, expect, it } from "vitest";
import { loadedDays, monthDays, shiftDays } from "@/lib/calendar-steps.ts";
import {
  entriesFor,
  periodFor,
  viewEntries,
} from "@/server/calendar-period.ts";

const LA = "America/Los_Angeles";
const loaded = (
  view: "day" | "week" | "month",
  date: string,
  around = true,
) => {
  const { from, to } = entriesFor(view, date, LA, around);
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

it.each(["day", "month"] as const)(
  "a computer loads only what %s shows, since it can't swipe",
  (view) => {
    const { from, to } = periodFor(view, "2030-03-14", LA);
    expect(loaded(view, "2030-03-14", false)).toEqual([
      new Date(from).toISOString(),
      new Date(to).toISOString(),
    ]);
  },
);

it("a Google event keeps its key when more load before it, and two alike differ", () => {
  const google = (title: string, day: string) => ({
    kind: "google" as const,
    title,
    starts: new Date(`${day}T17:00:00Z`),
    ends: new Date(`${day}T18:00:00Z`),
    allDay: false,
    calendarName: "Classes",
  });
  const lab = google("Lab", "2030-03-14");
  const [alone] = viewEntries([lab], LA);
  const [, later, twin] = viewEntries(
    [google("Lab", "2030-03-01"), lab, lab],
    LA,
  );
  expect(later!.key).toBe(alone!.key);
  expect(twin!.key).not.toBe(later!.key);
});

describe("the days a phone knows about", () => {
  it.each(["2030-03-10", "2030-03-13", "2030-03-16"])(
    "from %s, reach a day and a week away either way, with their whole weeks",
    (date) => {
      const { first, last } = loadedDays("day", date);
      expect([first, last]).toEqual(["2030-03-03", "2030-03-23"]);
      for (const by of [-7, -1, 1, 7]) {
        expect(shiftDays(date, by) >= first).toBe(true);
        expect(shiftDays(date, by) <= last).toBe(true);
      }
    },
  );

  it("stop after the next month, so the one after it is still loading", () => {
    const { last } = loadedDays("month", "2030-03-14");
    expect(last).toBe("2030-05-04");
  });
});

it.each([
  ["2030-02-10", 35, "2030-01-27", "2030-03-02"],
  ["2030-03-14", 42, "2030-02-24", "2030-04-06"],
])("Month draws whole weeks for %s", (date, count, first, last) => {
  const days = monthDays(date);
  expect([days.length, days[0], days.at(-1)]).toEqual([count, first, last]);
});
