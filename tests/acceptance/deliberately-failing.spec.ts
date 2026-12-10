import { expect, test } from "../support/test";

// Throwaway: shows a failing Playwright test fails ci (#21). Never merged.
test("deliberately failing", async () => {
  expect(1).toBe(2);
});
