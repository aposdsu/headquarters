import { test, expect } from "./test";

// One picture per example on /test/components, in light and dark mode at
// phone width (playwright.screenshots.config.ts). Add one for each example.

test("fixture example", async ({ page }) => {
  await page.goto("/test/components");
  await expect(page.getByTestId("fixture")).toHaveScreenshot("fixture.png");
});
