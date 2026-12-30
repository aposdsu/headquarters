import { describe, expect, it } from "vitest";
import {
  buildRepeat,
  type RepeatState,
} from "../../app/(app)/(shell)/events/repeat-fields.tsx";

// Which field a wrong repeat's message is about, so the form can go to it. The
// custom repeat is every week on Tuesdays and ends on Tuesday, March 30.
const tuesdays: RepeatState = {
  choice: "custom",
  custom: { every: "1", unit: "week", days: ["TU"], monthly: "weekday" },
  ends: { kind: "on", date: "2027-03-30", count: "8" },
};
const wrong = (state: RepeatState, start: string) => {
  const built = buildRepeat(state, start);
  return "error" in built ? built : null;
};

describe("The field a wrong repeat is about", () => {
  it("Confirm a date on a day it doesn't repeat on is about the repeat", () => {
    expect(wrong(tuesdays, "2027-03-10")).toEqual({
      error: expect.stringMatching(
        /^The first event is on .+, which isn't one of the days it repeats on\./,
      ),
      at: "event-repeat",
    });
  });

  it("Confirm a date past the end, on a day it doesn't repeat on, is about the end date, as its message is", () => {
    expect(wrong(tuesdays, "2027-04-07")).toEqual({
      error: "Choose an end date after the event's date.",
      at: "event-ends-date",
    });
  });

  it("Confirm a number of events that's too low is about the number", () => {
    const ends = { kind: "after" as const, date: "", count: "1" };
    expect(wrong({ ...tuesdays, ends }, "2027-03-09")).toEqual({
      error: "A series needs at least 2 events.",
      at: "event-ends-count",
    });
  });
});
