import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";

// With the invitations switch off (second server, port 3101) the update page
// answers not found, like the spreadsheet import, and Membership has no Import
// menu entry for it. The actions refusing are in member-update.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the update page answers not found while the invitations switch is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  const res = await page.goto("/members/update");
  expect(res?.status()).toBe(404);
  await expect(page.getByLabel("Member list")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Download member list" }),
  ).toHaveCount(0);
});
