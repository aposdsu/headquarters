import { expect, test } from "./test";

test.beforeEach(async ({ page }) => {
  await page.goto("/test/components/reports");
});

test("bar chart", async ({ page }) => {
  await expect(page.getByTestId("chart-bar")).toHaveScreenshot("chart-bar.png");
});

test("line chart", async ({ page }) => {
  const chart = page.getByTestId("chart-line");
  await expect(chart.locator(".recharts-line-curve")).toBeVisible();
  await expect(chart).toHaveScreenshot("chart-line.png");
});
