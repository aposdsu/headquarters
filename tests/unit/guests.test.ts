import { expect, it } from "vitest";
import {
  guestAnswersAreFresh,
  guestInitials,
  guestNameShown,
  isEmailAddress,
  splitAddresses,
} from "../../lib/guests.ts";

it("splits a pasted list on commas, semicolons, spaces and new lines", () => {
  expect(splitAddresses("a@x.org, b@x.org;c@x.org\nd@x.org  e@x.org")).toEqual([
    "a@x.org",
    "b@x.org",
    "c@x.org",
    "d@x.org",
    "e@x.org",
  ]);
  expect(splitAddresses(" , ;\n")).toEqual([]);
});

it("tells an address from something that isn't one", () => {
  expect(isEmailAddress("sam.rivera@gmail.com")).toBe(true);
  expect(isEmailAddress("sam.rivera")).toBe(false);
  expect(isEmailAddress("sam@")).toBe(false);
});

it("takes the first letters of the first two words for initials", () => {
  expect(guestInitials("Sam Rivera")).toBe("SR");
  expect(guestInitials("  maria  de la cruz ")).toBe("MD");
  expect(guestInitials("")).toBe("?");
});

it("shows a guest known only by their address to the organisers alone", () => {
  const byEmail = { name: "sam@x.org", email: "sam@x.org" };
  expect(guestNameShown(byEmail, true)).toBe("sam@x.org");
  expect(guestNameShown(byEmail, false)).toBe("Guest");
  const named = { name: "Sam Rivera", email: "sam@x.org" };
  expect(guestNameShown(named, false)).toBe("Sam Rivera");
});

it("counts answers read under 10 minutes ago as fresh, and none as old", () => {
  const at = new Date("2027-02-10T20:00:00Z");
  const ago = (minutes: number) => new Date(at.getTime() - minutes * 60_000);
  expect(guestAnswersAreFresh(ago(9), at)).toBe(true);
  expect(guestAnswersAreFresh(ago(10), at)).toBe(false);
  expect(guestAnswersAreFresh(null, at)).toBe(false);
});
