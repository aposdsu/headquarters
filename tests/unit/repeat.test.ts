import { expect, it } from "vitest";
import { planSeries, repeatWords, type Repeat } from "@/lib/repeat.ts";

const weekly = (ends: Repeat["ends"], days?: Repeat["days"]): Repeat => ({
  every: 1,
  unit: "week",
  days,
  ends,
});

it("words a repeat the way the form and the event page show it", () => {
  // Tue, Mar 16 2027 is the third Tuesday.
  const start = "2027-03-16";
  expect(repeatWords(weekly({ after: 4 }, ["TU"]), start)).toBe(
    "Every Tuesday",
  );
  expect(repeatWords(weekly({ after: 4 }), start)).toBe("Every Tuesday");
  expect(
    repeatWords(
      { every: 2, unit: "week", days: ["TH", "TU"], ends: { after: 4 } },
      start,
    ),
  ).toBe("Every 2 weeks on Tuesday and Thursday");
  expect(repeatWords(weekly({ after: 4 }, ["MO", "WE", "FR"]), start)).toBe(
    "Every week on Monday, Wednesday and Friday",
  );
  expect(
    repeatWords({ every: 1, unit: "day", ends: { after: 3 } }, start),
  ).toBe("Every day");
  expect(
    repeatWords({ every: 3, unit: "day", ends: { after: 3 } }, start),
  ).toBe("Every 3 days");
  expect(
    repeatWords(
      { every: 1, unit: "month", monthly: "weekday", ends: { after: 3 } },
      start,
    ),
  ).toBe("Every month on the third Tuesday");
  expect(
    repeatWords(
      { every: 2, unit: "month", monthly: "day", ends: { after: 3 } },
      start,
    ),
  ).toBe("Every 2 months on day 16");
});

it("refuses a series that can't be made, with the words the form shows", () => {
  const start = "2027-03-02";
  expect(planSeries(start, weekly({ after: 1 }))).toEqual({
    ok: false,
    message: "A series needs at least 2 events.",
  });
  expect(planSeries(start, weekly({ on: "2027-03-02" }))).toEqual({
    ok: false,
    message: "Choose an end date after the event's date.",
  });
  // A Tuesday start that repeats only on Thursdays isn't a series from it.
  expect(planSeries(start, weekly({ after: 3 }, ["TH"]))).toMatchObject({
    ok: false,
  });
  expect(
    planSeries(start, { every: 1, unit: "day", ends: { after: 100 } }),
  ).toMatchObject({ ok: true });
  expect(
    planSeries(start, { every: 1, unit: "day", ends: { on: "2099-01-01" } }),
  ).toEqual({
    ok: false,
    message: "A series can have at most 100 events. Choose an earlier end.",
  });
});

it("ends a series on the date it names, counting that date", () => {
  const plan = planSeries("2027-03-02", weekly({ on: "2027-03-23" }, ["TU"]));
  expect(plan).toEqual({
    ok: true,
    dates: ["2027-03-02", "2027-03-09", "2027-03-16", "2027-03-23"],
  });
});

it("puts a monthly weekday on the last one when the start is the last", () => {
  // Wed, Mar 31 2027 is the last Wednesday; April's is the 28th.
  expect(
    planSeries("2027-03-31", {
      every: 1,
      unit: "month",
      monthly: "weekday",
      ends: { after: 3 },
    }),
  ).toEqual({ ok: true, dates: ["2027-03-31", "2027-04-28", "2027-05-26"] });
});
