import { expect, it } from "vitest";
import { leftAloneLine } from "@/app/(app)/(shell)/settings/chapter/terms/[id]/start/words";

const fall = { name: "Fall 2027", startsOn: "2027-08-24" };

it("says why nothing carries over when there's no term to copy, before and after the first day", () => {
  expect(leftAloneLine(fall, "source-deleted", false)).toBe(
    "Nothing carries over to Fall 2027, because the term it would carry over was deleted. Set up what's missing here.",
  );
  expect(leftAloneLine(fall, "first", false)).toBe(
    "Nothing carries over to Fall 2027, because no term before it has anything to carry over. Set up what's missing here.",
  );
  expect(leftAloneLine(fall, "first", true)).toBe(
    "Nothing carried over to Fall 2027, because no term before it had anything to carry over. Set up what's missing here.",
  );
});
