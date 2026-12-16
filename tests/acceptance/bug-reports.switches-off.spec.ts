import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  SEEDED,
  control,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";

// With every feature switch off (the second server) there's no way to report a
// bug from any menu. The action refusing is in bug-reports.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm no Report a bug entry is anywhere while the bug-reports switch is off", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  for (const path of ["/", "/events", "/settings", "/menu"]) {
    await page.goto(path);
    if (path !== "/menu") await openMenu(page);
    await expect(page.getByText("Report a bug")).toHaveCount(0);
    await expect(control(page, "Report a bug")).toHaveCount(0);
  }
  await shot(page, testInfo, "no-entry");
});
