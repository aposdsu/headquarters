import { describe, expect, test } from "vitest";
import { defaultSignUpsLock } from "@/lib/sign-ups-lock";

// Where sign-ups lock until someone chooses otherwise: 5:00 PM the day before
// the start in the chapter's time zone, or the start once that has passed.
// Times of day are minutes after midnight.

const ZONE = "America/Los_Angeles";
const AT_9_AM = 9 * 60;
const AT_5_PM = 17 * 60;

const lock = (date: string, now: string) =>
  defaultSignUpsLock({ date, time: AT_9_AM }, new Date(now), ZONE);

describe("the default sign-ups lock", () => {
  test("Confirm sign-ups lock at 5:00 PM the day before the event starts", () => {
    expect(lock("2027-03-19", "2027-03-01T20:00:00Z")).toEqual({
      date: "2027-03-18",
      time: AT_5_PM,
    });
  });

  test("Confirm sign-ups lock at the start once 5:00 PM the day before has passed in the chapter's time zone", () => {
    // 4:30 PM on March 18 in Los Angeles, then 5:30 PM.
    expect(lock("2027-03-19", "2027-03-18T23:30:00Z")).toEqual({
      date: "2027-03-18",
      time: AT_5_PM,
    });
    expect(lock("2027-03-19", "2027-03-19T00:30:00Z")).toEqual({
      date: "2027-03-19",
      time: AT_9_AM,
    });
  });

  test("Confirm an event on the first of a month locks on the last day of the month before", () => {
    expect(lock("2027-05-01", "2027-04-01T20:00:00Z")).toEqual({
      date: "2027-04-30",
      time: AT_5_PM,
    });
  });

  test("Confirm 5:00 PM the day before is read with the chapter's clock on both sides of a daylight saving change", () => {
    // Clocks have just gone forward: this is 5:30 PM on March 14.
    expect(lock("2027-03-15", "2027-03-15T00:30:00Z")).toEqual({
      date: "2027-03-15",
      time: AT_9_AM,
    });
    // Clocks have just gone back: this is 4:30 PM on November 7.
    expect(lock("2027-11-08", "2027-11-08T00:30:00Z")).toEqual({
      date: "2027-11-07",
      time: AT_5_PM,
    });
  });
});
