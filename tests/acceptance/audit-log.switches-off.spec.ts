import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

// With the audit-log switch off (second server, port 3101) the audit log
// answers not found, even for an admin, and nothing in the menu or on the
// page links to it.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the audit log answers not found while audit-log is off, and no menu entry or link points to it", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  const res = await page.goto("/admin/audit");
  expect(res?.status()).toBe(404);

  await page.goto("/");
  const menu = await openMenu(page);
  await expect(menu.getByRole("link", { name: "Audit log" })).toHaveCount(0);
  await expect(page.locator('a[href*="/admin/audit"]')).toHaveCount(0);
});
