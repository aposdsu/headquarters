import { expect, it } from "vitest";

// Throwaway: shows a failing Vitest test fails ci (#21). Never merged.
it("deliberately failing", () => {
  expect(1).toBe(2);
});
