// Where the Events calendar's Previous and Next go, worked out from a date
// without the server.
import { describe, expect, it } from "vitest";
import { stepsFrom } from "../../lib/calendar-steps.ts";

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
});
