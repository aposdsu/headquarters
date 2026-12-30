import { expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  makeSystemAdmin,
  removeSystemAdminRow,
  signInSystemAdmin,
  test,
} from "./system-page-helpers";
import { isPhone, needsDatabase } from "./shell-helpers";
import {
  main,
  seedEvent,
  seedEventFile,
  tag,
  tidy,
} from "./stored-files-helpers";

// Rows per page is kept for each person on the server, so it survives signing
// in again and a different computer. The audit log's own test is in
// audit-log-table.spec.ts.

needsDatabase();

test("Confirm the Rows per page chosen on Stored files is still chosen after signing in on another computer", async ({
  browser,
  page,
}) => {
  test.skip(isPhone(page), "Phones show more instead of paging.");
  const t = tag();
  const eventId = await seedEvent(`Prefs ${t}`);
  await seedEventFile(t, eventId, `Doc ${t}.pdf`, { object: false });
  const admin = await makeSystemAdmin();
  const other = await browser.newContext({ viewport: page.viewportSize() });
  try {
    await signInSystemAdmin(page.context(), admin.email);
    await page.goto("/system/files");
    const field = main(page).getByRole("combobox", { name: "Rows per page" });
    await expect(field).toBeVisible();
    await expect(field.locator("option")).toHaveText([
      "50",
      "100",
      "250",
      "500",
    ]);
    await field.selectOption({ label: "250" });
    await expect(field).toHaveValue(/250/);

    await expect
      .poll(async () => {
        const { rows } = await getDb().$client.query(
          "select value from system_admin_preferences where system_admin_id = $1 and name = 'stored-files-rows'",
          [admin.id],
        );
        return rows[0]?.value;
      })
      .toBe(250);

    await page.context().clearCookies();
    await signInSystemAdmin(page.context(), admin.email);
    await page.goto("/system/files");
    await expect(
      main(page).getByRole("combobox", { name: "Rows per page" }),
    ).toHaveValue(/250/);

    await signInSystemAdmin(other, admin.email);
    const second = await other.newPage();
    await second.goto("/system/files");
    await expect(
      main(second).getByRole("combobox", { name: "Rows per page" }),
    ).toHaveValue(/250/);
  } finally {
    await other.close();
    await removeSystemAdminRow(admin.id);
    await tidy(t);
  }
});
