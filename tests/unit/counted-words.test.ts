import { expect, it } from "vitest";
import { repeatsWords } from "@/app/(app)/(shell)/events/[id]/event-parts.tsx";
import { coversEveryone, plural, spotsOf } from "@/lib/counted-words.ts";
import { newCodesText } from "@/lib/two-step.ts";

// One of something reads as one.

it("says how many spots are taken of one or more", () => {
  expect(spotsOf(0, 1)).toBe("0 of 1 spot");
  expect(spotsOf(1, 20)).toBe("1 of 20 spots");
});

it("says how many an audience of everyone covers", () => {
  expect(coversEveryone(1)).toBe("Covers 1 member.");
  expect(coversEveryone(615)).toBe("Covers all 615 members.");
});

it("says what making new backup codes does to the ones left", () => {
  expect(newCodesText(8)).toBe("Your 8 unused codes stop working.");
  expect(newCodesText(1)).toBe("Your 1 unused code stops working.");
  expect(newCodesText(0)).toBe("You've used all your codes.");
});

it("says how many events a series has left", () => {
  const until = (events: number) => {
    const starts = new Date("2027-03-04T20:00:00Z");
    return repeatsWords(
      { repeat: { every: 1, unit: "week", ends: { after: 5 } }, starts },
      { events, lastStarts: starts },
      "UTC",
    )?.until;
  };
  expect(until(1)).toBe("Until Thu, Mar 4 · 1 event");
  expect(until(5)).toBe("Until Thu, Mar 4 · 5 events");
});

it("says a count with its noun, plural unless it is one", () => {
  expect(plural(0, "file")).toBe("0 files");
  expect(plural(1, "file")).toBe("1 file");
  expect(plural(2, "person", "people")).toBe("2 people");
  expect(plural(1, "person", "people")).toBe("1 person");
  expect(plural(1000, "member")).toBe("1000 members");
});
