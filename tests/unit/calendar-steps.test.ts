// Where the Events calendar's Previous and Next go, worked out from a date
// without the server.
import { describe, expect, it } from "vitest";
import { isCalendarDate, stepsFrom } from "../../lib/calendar-steps.ts";

describe("stepsFrom", () => {
  it("steps a day at a time in Day", () => {
    expect(stepsFrom("day", "2030-03-01")).toEqual({
      previous: "2030-02-28",
      next: "2030-03-02",
    });
  });

  it("steps from the week's Sunday in Week", () => {
    // Wed, Mar 13 2030 is in the week of Sun, Mar 10.
    expect(stepsFrom("week", "2030-03-13")).toEqual({
      previous: "2030-03-03",
      next: "2030-03-17",
    });
  });

  it("steps from the same Sunday on a Saturday and on the Sunday itself", () => {
    // Sat, Mar 16 2030 and Sun, Mar 10 2030 are both in the week of Mar 10.
    for (const date of ["2030-03-16", "2030-03-10"])
      expect(stepsFrom("week", date)).toEqual({
        previous: "2030-03-03",
        next: "2030-03-17",
      });
  });

  it("steps across a month and a year in Week", () => {
    // Tue, Dec 31 2030 is in the week of Sun, Dec 29.
    expect(stepsFrom("week", "2030-12-31")).toEqual({
      previous: "2030-12-22",
      next: "2031-01-05",
    });
  });

  it("steps from December into January and back in Month", () => {
    expect(stepsFrom("month", "2030-12-15")).toEqual({
      previous: "2030-11-01",
      next: "2031-01-01",
    });
    expect(stepsFrom("month", "2031-01-01").previous).toBe("2030-12-01");
  });

  it("steps to the first of the next and last month in Month and List", () => {
    for (const view of ["month", "list"] as const)
      expect(stepsFrom(view, "2030-01-31")).toEqual({
        previous: "2029-12-01",
        next: "2030-02-01",
      });
  });

  it("lands two periods on when it steps again from where it stepped", () => {
    const once = stepsFrom("month", "2030-11-01").next;
    expect(stepsFrom("month", once).next).toBe("2031-01-01");
  });

  it("takes only real dates", () => {
    expect(isCalendarDate("2030-02-28")).toBe(true);
    expect(isCalendarDate("2032-02-29")).toBe(true);
    for (const bad of [
      "2030-02-31",
      "2030-02-29",
      "2030-13-01",
      "2030-3-1",
      "",
    ])
      expect(isCalendarDate(bad)).toBe(false);
  });
});
