import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";
import { makeEvent, tag } from "./closing-queue-helpers";
import { execMemberId } from "./events-helpers";

// With every feature switch off (second server) events are off, so Requirements
// has no Events to close and nothing in the menu offers Approvals for closing or
// suggesting events. Both servers share one database, so the first test saves
// an ended, unclosed event the executive board can close: without it the section
// would be empty, and so hidden, whether or not the switch hid it.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm Requirements has no Events to close section while the events switch is off, even for the executive board", async ({
  context,
  page,
}) => {
  const title = `Queue ${tag()} off`;
  await makeEvent({
    title,
    endedDaysAgo: 2.1,
    organiserId: await execMemberId(),
  });
  await signIn(context, SEEDED.exec);
  await page.goto("/tasks");
  await expect(page.getByText(title)).toHaveCount(0);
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
  const response = await page.goto("/closing-queue");
  expect(response?.status()).toBe(404);
  expect(new URL(page.url()).pathname).toBe("/closing-queue");
  await expect(
    page.getByRole("heading", { name: /Waiting to be closed|Events to close/ }),
  ).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Closing queue" })).toHaveCount(
    0,
  );
});
