import { offURL } from "../support/ports";
import { test, expect } from "../support/test";

// Ticket 27, criteria 1 and 9: this file runs against the second server started with APP_SWITCHES=off. A
// switched-off feature's page answers not found. The status is read with a
// request so the check doesn't depend on how the not-found page looks.

// The normal phone and desktop projects run this file, pointed at the second
// server (APP_SWITCHES=off, port 3101) instead of the main one.
test.use({ baseURL: offURL });

test("Confirm a page behind a switched-off feature answers not found", async ({
  context,
}) => {
  const response = await context.request.get("/test/feature-switch");
  expect(response.status()).toBe(404);
  expect(await response.text()).not.toContain("Calendar reading is on.");
});
