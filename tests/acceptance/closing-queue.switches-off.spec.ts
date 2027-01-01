import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";

// With every feature switch off (second server) events are off, so Requirements
// has no Events to close and nothing in the menu offers Approvals for closing or
// suggesting events.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm Requirements has no Events to close section while the events switch is off, even for the executive board", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/tasks");
  await expect(
    page.getByRole("heading", { name: "Requirements", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /^Events to close/ }),
  ).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /^Mine/ })).toHaveCount(0);
});

test("Confirm the old Closing queue address never shows a closing list while the events switch is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/closing-queue");
  await expect(
    page.getByRole("heading", { name: /Waiting to be closed|Events to close/ }),
  ).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Closing queue" })).toHaveCount(
    0,
  );
});
