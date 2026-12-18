import { describe, expect, it } from "vitest";
import {
  clockWords,
  isWakingWindow,
  wakingDeadline,
} from "../../lib/waking-hours.ts";

const LA = "America/Los_Angeles";
const DAY = { start: "08:00", end: "22:00" };

// Pacific wall-clock times as instants, for readable cases.
const pt = (wall: string, offset = "-08:00") => new Date(`${wall}${offset}`);

describe("wakingDeadline", () => {
  it("runs straight through inside the window", () => {
    expect(wakingDeadline(pt("2027-03-02T10:00"), 3, DAY, LA)).toEqual(
      pt("2027-03-02T13:00"),
    );
  });

  it("carries the rest of the hold over to the next morning", () => {
    // An hour before 10 pm, then two from 8 am.
    expect(wakingDeadline(pt("2027-03-02T21:00"), 3, DAY, LA)).toEqual(
      pt("2027-03-03T10:00"),
    );
  });

  it("starts at 8 am when the spot opens in the night", () => {
    expect(wakingDeadline(pt("2027-03-03T02:30"), 3, DAY, LA)).toEqual(
      pt("2027-03-03T11:00"),
    );
    expect(wakingDeadline(pt("2027-03-02T23:15"), 3, DAY, LA)).toEqual(
      pt("2027-03-03T11:00"),
    );
  });

  it("ends exactly at 10 pm when that's where the hours run out", () => {
    expect(wakingDeadline(pt("2027-03-02T19:00"), 3, DAY, LA)).toEqual(
      pt("2027-03-02T22:00"),
    );
  });

  it("spans several days for a hold longer than a day's window", () => {
    expect(wakingDeadline(pt("2027-03-02T20:00"), 20, DAY, LA)).toEqual(
      pt("2027-03-04T12:00"),
    );
  });

  it("follows the chapter's window and time zone", () => {
    const late = { start: "09:30", end: "21:00" };
    expect(wakingDeadline(pt("2027-03-02T20:00"), 2, late, LA)).toEqual(
      pt("2027-03-03T10:30"),
    );
    expect(
      wakingDeadline(new Date("2027-03-02T21:00Z"), 3, DAY, "UTC"),
    ).toEqual(new Date("2027-03-03T10:00Z"));
  });

  it("keeps to the wall clock across the change to daylight saving", () => {
    // Clocks go forward at 2 am on Sunday, March 14, 2027.
    expect(wakingDeadline(pt("2027-03-13T21:00"), 3, DAY, LA)).toEqual(
      pt("2027-03-14T10:00", "-07:00"),
    );
  });
});

describe("isWakingWindow", () => {
  it("needs two times with the start first", () => {
    expect(isWakingWindow(DAY)).toBe(true);
    expect(isWakingWindow({ start: "22:00", end: "08:00" })).toBe(false);
    expect(isWakingWindow({ start: "08:00", end: "08:00" })).toBe(false);
    expect(isWakingWindow({ start: "8:00", end: "22:00" })).toBe(false);
  });
});

describe("clockWords", () => {
  it("says a time of day the way the app writes it", () => {
    expect(clockWords("08:00")).toBe("8 AM");
    expect(clockWords("22:00")).toBe("10 PM");
    expect(clockWords("00:00")).toBe("12 AM");
    expect(clockWords("12:30")).toBe("12:30 PM");
  });
});
