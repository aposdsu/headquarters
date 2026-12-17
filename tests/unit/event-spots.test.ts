import { expect, it } from "vitest";
import { countSpots, isFull } from "../../server/events.ts";

it("counts guests as spots, except a guest who answered No", () => {
  expect(countSpots(3, [])).toBe(3);
  expect(
    countSpots(3, [
      { declined: false },
      { declined: true },
      { declined: false },
    ]),
  ).toBe(5);
});

it("is full at the limit, never with no limit", () => {
  expect(isFull({ attendanceLimit: 10, spotsTaken: 9 })).toBe(false);
  expect(isFull({ attendanceLimit: 10, spotsTaken: 10 })).toBe(true);
  expect(isFull({ attendanceLimit: null, spotsTaken: 500 })).toBe(false);
});
