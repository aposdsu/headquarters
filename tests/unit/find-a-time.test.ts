import { describe, expect, it } from "vitest";
import {
  clampWeek,
  dragTo,
  stretchOf,
  sundayOf,
  timesOf,
  windowStart,
} from "@/lib/find-a-time";

const at = (date: string, time: number) => ({ date, time });

describe("the week an event's date is in", () => {
  it("starts on the Sunday on or before the date", () => {
    expect(sundayOf("2027-03-02")).toBe("2027-02-28");
    expect(sundayOf("2027-02-28")).toBe("2027-02-28");
    expect(sundayOf("2027-03-06")).toBe("2027-02-28");
  });

  it("stays between the first and last week the map reads", () => {
    expect(clampWeek("2027-01-03", "2027-02-07", "2027-03-28")).toBe(
      "2027-02-07",
    );
    expect(clampWeek("2027-05-02", "2027-02-07", "2027-03-28")).toBe(
      "2027-03-28",
    );
    expect(clampWeek("2027-03-07", "2027-02-07", "2027-03-28")).toBe(
      "2027-03-07",
    );
  });
});

describe("an event's time as cells", () => {
  const week = "2027-02-28";

  it("outlines a one-day event inside the map's hours", () => {
    expect(
      stretchOf(
        week,
        at("2027-03-02", 19 * 60),
        at("2027-03-02", 21 * 60),
        false,
      ),
    ).toEqual({ day: 2, from: 24, to: 28 });
  });

  it("outlines nothing for all-day, multi-day, other-week or out-of-hours events", () => {
    const s = at("2027-03-02", 19 * 60);
    const e = at("2027-03-02", 21 * 60);
    expect(stretchOf(week, s, e, true)).toBeNull();
    expect(stretchOf(week, s, at("2027-03-03", 60), false)).toBeNull();
    expect(stretchOf("2027-03-07", s, e, false)).toBeNull();
    expect(stretchOf(week, at("2027-03-02", 6 * 60), e, false)).toBeNull();
    expect(stretchOf(week, s, at("2027-03-02", 23 * 60), false)).not.toBeNull();
    expect(
      stretchOf(week, s, at("2027-03-02", 23 * 60 + 30), false),
    ).toBeNull();
    expect(stretchOf(week, s, at("2027-03-02", 24 * 60), false)).toBeNull();
  });

  it("turns a stretch back into the event's date and times", () => {
    expect(timesOf(week, { day: 2, from: 24, to: 28 })).toEqual({
      start: at("2027-03-02", 19 * 60),
      end: at("2027-03-02", 21 * 60),
    });
  });
});

describe("the rows a phone shows", () => {
  it("centres 12 rows on the event, keeping inside the map", () => {
    expect(windowStart({ day: 2, from: 24, to: 28 })).toBe(20);
    expect(windowStart({ day: 2, from: 10, to: 14 })).toBe(6);
    expect(windowStart({ day: 2, from: 0, to: 2 })).toBe(0);
  });

  it("shows 5:00 to 11:00 PM when the event isn't in the week", () => {
    expect(windowStart(null)).toBe(20);
  });
});

describe("dragging", () => {
  it("picks cells up or down one day, half an hour each", () => {
    const drag = { mode: "pick", day: 3, anchor: 10 } as const;
    expect(dragTo(drag, 3, 10)).toEqual({ day: 3, from: 10, to: 11 });
    expect(dragTo(drag, 5, 13)).toEqual({ day: 3, from: 10, to: 14 });
    expect(dragTo(drag, 3, 7)).toEqual({ day: 3, from: 7, to: 11 });
  });

  it("moves the event keeping its length", () => {
    const drag = { mode: "move", offset: 1, length: 4 } as const;
    expect(dragTo(drag, 4, 9)).toEqual({ day: 4, from: 8, to: 12 });
    expect(dragTo(drag, 1, 31)).toEqual({ day: 1, from: 28, to: 32 });
    expect(dragTo(drag, 1, 0)).toEqual({ day: 1, from: 0, to: 4 });
  });

  it("changes the start or the end from an edge, leaving one cell at least", () => {
    expect(dragTo({ mode: "top", day: 2, to: 28 }, 2, 20)).toEqual({
      day: 2,
      from: 20,
      to: 28,
    });
    expect(dragTo({ mode: "top", day: 2, to: 28 }, 2, 30)).toEqual({
      day: 2,
      from: 27,
      to: 28,
    });
    expect(dragTo({ mode: "bottom", day: 2, from: 24 }, 2, 29)).toEqual({
      day: 2,
      from: 24,
      to: 30,
    });
    expect(dragTo({ mode: "bottom", day: 2, from: 24 }, 2, 10)).toEqual({
      day: 2,
      from: 24,
      to: 25,
    });
  });
});
