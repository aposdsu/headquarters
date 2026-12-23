import { expect, it } from "vitest";
import { requirementTwice } from "@/lib/event-credit.ts";

const rows = (...ids: string[]) =>
  ids.map((requirementId) => ({ requirementId }));

it("finds the row that lists a requirement again", () => {
  expect(requirementTwice(rows("a", "b"))).toBe(null);
  expect(requirementTwice(rows("a", "b", "a"))).toBe(2);
  // Rows nobody has filled in yet.
  expect(requirementTwice(rows("", ""))).toBe(null);
});

it("leaves an event that already had one twice, but adds no more", () => {
  const saved = rows("a", "a", "b");
  expect(requirementTwice(rows("a", "b", "a"), saved)).toBe(null);
  expect(requirementTwice(rows("a", "a", "a"), saved)).toBe(2);
  expect(requirementTwice(rows("a", "a", "b", "b"), saved)).toBe(3);
});
