import { test, expect } from "../support/test";

// A setting whose feature isn't switched on yet. The component examples page
// (/test/components) shows <WaitsForSwitch what="Two-step sign-in for members" />
// in an element with data-testid="waits-for-switch".

test("Confirm a setting that waits for a switch says it isn't switched on yet and that HQ's developers turn it on, without pointing at a screen the reader can't use", async ({
  page,
}) => {
  await page.goto("/test/components");
  const note = page.getByTestId("waits-for-switch");
  await expect(note).toBeVisible();
  await expect(note).toHaveText(
    "Two-step sign-in for members isn't switched on yet. HQ's developers turn it on once it's ready.",
  );
  await expect(note).not.toContainText("Feature switches");
  await expect(note).not.toContainText("turn it on in");
});
