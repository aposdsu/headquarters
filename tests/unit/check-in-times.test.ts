import { describe, expect, it } from "vitest";
import {
  BEFORE_HALFWAY,
  checkInClosesAt,
  checkInProblem,
  checkInWindow,
  closesChoices,
  defaultCloses,
  opensChoices,
  OUTSIDE_EVENT,
  TOO_SHORT,
} from "@/lib/check-in-times";

const MIN = 60_000;
const starts = new Date("2027-03-02T14:00:00Z");
const event = (minutes: number) => ({
  starts,
  ends: new Date(starts.getTime() + minutes * MIN),
});

describe("check-in times", () => {
  it("offers every choice, in time order, for a 3-hour event", () => {
    expect(closesChoices(event(180), "30-before-start")).toEqual([
      "at-start",
      "10-after-start",
      "20-after-start",
      "30-after-start",
      "1h-after-start",
      "halfway",
      "1h-before-end",
      "30-before-end",
      "10-before-end",
      "at-end",
    ]);
  });

  it("leaves out choices that keep check-in open under 30 minutes", () => {
    expect(closesChoices(event(180), "at-start")[0]).toBe("30-after-start");
  });

  it("offers before-the-end choices only when later than halfway", () => {
    // Halfway through a 90-minute event is 45 minutes in; 1 hour before the
    // end is 30 minutes in.
    expect(closesChoices(event(90), "30-before-start")).not.toContain(
      "1h-before-end",
    );
  });

  it("offers one choice per time, halfway when it's one of them", () => {
    // In a 1-hour event, 30 minutes after the start is halfway.
    const choices = closesChoices(event(60), "30-before-start");
    expect(choices).toContain("halfway");
    expect(choices).not.toContain("30-after-start");
    expect(choices).not.toContain("30-before-end");
  });

  it("doesn't offer opening at the start for an event under 30 minutes", () => {
    expect(opensChoices(event(20))).toEqual(["30-before-start"]);
    expect(opensChoices(event(30))).toEqual(["30-before-start", "at-start"]);
  });

  it("closes halfway to start, or the first long-enough choice when halfway is too soon", () => {
    expect(defaultCloses(event(120), "30-before-start")).toBe("halfway");
    expect(
      checkInClosesAt(event(30), "halfway").getTime() - starts.getTime(),
    ).toBe(15 * MIN);
    // Opening at the start of a 40-minute event, halfway is 20 minutes in.
    expect(defaultCloses(event(40), "at-start")).toBe("30-after-start");
  });

  it("says why a saved pair no longer works after the event's times change", () => {
    expect(checkInProblem(event(180), "at-start", "10-after-start")).toEqual({
      field: "checkInCloses",
      message: TOO_SHORT,
    });
    expect(
      checkInProblem(event(30), "30-before-start", "1h-after-start"),
    ).toEqual({ field: "checkInCloses", message: OUTSIDE_EVENT });
    expect(checkInProblem(event(20), "at-start", "at-end")).toEqual({
      field: "checkInOpens",
      message: TOO_SHORT,
    });
    // In a 1-hour event, 1 hour before the end is the start: not later than
    // halfway, so it isn't a choice.
    expect(
      checkInProblem(event(60), "30-before-start", "1h-before-end"),
    ).toEqual({ field: "checkInCloses", message: BEFORE_HALFWAY });
    // In a 2-hour event, 1 hour after the start is halfway: the same time.
    expect(
      checkInProblem(event(120), "30-before-start", "1h-after-start"),
    ).toBeNull();
    expect(checkInProblem(event(180), "30-before-start", "halfway")).toBeNull();
  });

  it("is open from opening until closing", () => {
    const e = {
      ...event(120),
      checkInOpens: "30-before-start" as const,
      checkInCloses: "halfway" as const,
    };
    const at = (m: number) => new Date(starts.getTime() + m * MIN);
    expect(checkInWindow(e, at(-31)).state).toBe("not-open");
    expect(checkInWindow(e, at(-30)).state).toBe("open");
    expect(checkInWindow(e, at(59)).state).toBe("open");
    expect(checkInWindow(e, at(60)).state).toBe("closed");
  });
});
