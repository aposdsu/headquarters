import { signIn } from "../support/auth";
import { expect } from "../support/test";
import {
  askToSave,
  box,
  bulk,
  setSwitch,
  confirmSave,
  labelOf,
  openFeature,
  test,
} from "./feature-switches-page-helpers";
import { click, isPhone, SEEDED, shot } from "./shell-helpers";
import {
  makeSystemAdmin,
  removeSystemAdminRow,
  signInSystemAdmin,
} from "./system-page-helpers";
import { madeUpLastName } from "./system-admin-names-helpers";

// What a system admin changes is written with their name and the words
// "system admin": in a feature switch's history and in the audit log. These
// change a feature switch's stored row, which the whole chapter shares, so this
// file runs apart from the other specs (the switch page's helpers put it back).

test("Confirm a feature switch's history and the audit log name the system admin who turned it on, with the words system admin", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(90_000);
  const first = "Morgan";
  const last = madeUpLastName();
  const full = `${first} ${last}`;
  const me = await makeSystemAdmin(undefined, {
    firstName: first,
    lastName: last,
  });
  await setSwitch("requirements", "off");
  try {
    await signInSystemAdmin(context, me.email);

    const label = labelOf("requirements");
    await page.goto("/system/feature-switches");
    await bulk(page, [label], "Everyone");
    await askToSave(page);
    await confirmSave(page);
    await page.reload();
    await openFeature(page, label);
    await expect(box(page, "History")).toContainText(
      new RegExp(`${full}, system admin, turned it on`),
    );
    await expect(page.getByText(me.email)).toHaveCount(0);
    await shot(page, testInfo, "switch-history-names-the-system-admin");

    await context.clearCookies();
    await signIn(context, SEEDED.admin);
    await page.goto("/admin/audit");
    const entry = page
      .getByRole("main")
      .getByRole(isPhone(page) ? "listitem" : "row")
      .filter({ hasText: full })
      .first();
    await expect(entry).toBeVisible();
    if (isPhone(page)) {
      await expect(entry).toContainText(full);
      await expect(entry).toContainText(/Changed: .*On/);
    } else {
      await expect(entry.getByRole("cell").nth(1)).toContainText(full);
      // Role is left to View.
      await click(page.getByRole("main").getByRole("button", { name: "View" }));
      await click(page.getByRole("menuitemcheckbox", { name: "Role" }));
      await page.keyboard.press("Escape");
      await expect(
        entry.getByRole("cell", { name: "System admin", exact: true }),
      ).toBeVisible();
    }
    await shot(page, testInfo, "audit-log-names-the-system-admin");
  } finally {
    await removeSystemAdminRow(me.id);
  }
});
