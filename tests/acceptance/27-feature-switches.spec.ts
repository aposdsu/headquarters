import { test, expect } from "../support/test";

// Ticket 27, criteria 1, 2 and 9: the e2e server runs with every switch on
// (APP_SWITCHES=on) and the test-only page behind "calendar-reading" shows.
// The switched-off half is in 27-feature-switches.switches-off.spec.ts.
// Needs no database: the page reads no data when every switch is on.

test("Confirm a page behind a switch shows when every switch is on", async ({
  page,
}, testInfo) => {
  const response = await page.goto("/test/feature-switch");
  expect(response?.status()).toBe(200);
  await expect(page.getByText("Calendar reading is on.")).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("feature-switch-on.png"),
  });
});
