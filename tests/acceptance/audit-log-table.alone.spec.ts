import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  holdChapterSettings,
  keepGeneralSettings,
} from "./chapter-settings-helpers";
import { tag } from "./roster-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";

// A chapter setting is read by every spec, so the test that changes the
// chapter's name holds the chapter-settings lock and puts the rows back.

needsDatabase();

test("Confirm changing the chapter's name is recorded as a setting with its old and new value in Before and After", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "The columns are read on a computer.");
  const letGo = await holdChapterSettings(testInfo, "exclusive");
  try {
    const putBack = await keepGeneralSettings();
    try {
      const { rows } = await getDb().$client.query(
        "select value from chapter_settings where name = 'name'",
      );
      const oldName = (rows[0] as { value: string } | undefined)?.value;
      const newName = `Zeta ${tag()}`.slice(0, 24);
      await signIn(context, SEEDED.admin);
      await page.goto("/settings/chapter/general");
      await page.getByLabel("App name", { exact: true }).fill(newName);
      await click(
        page
          .getByRole("button", { name: "Save changes" })
          .filter({ visible: true })
          .first(),
      );
      await expect(
        page.getByText("Saved.", { exact: true }).first(),
      ).toBeVisible();

      await page.goto("/admin/audit");
      const main = page.getByRole("main");
      await main.getByRole("searchbox", { name: "Search" }).fill(newName);
      const row = main
        .getByRole("table")
        .first()
        .getByRole("row")
        .filter({ hasText: newName })
        .first();
      await expect(row).toBeVisible();
      await expect(row).toContainText("Changed");
      await expect(row).toContainText(newName);
      if (oldName) await expect(row).toContainText(oldName);
      await shot(page, testInfo, "audit-log-setting-before-after");
      await click(row.getByRole("cell").nth(0));
      await expect(page.getByText("Entry ID")).toBeVisible();
      await expect(
        page.getByText(newName).filter({ visible: true }).first(),
      ).toBeVisible();
    } finally {
      await putBack();
    }
  } finally {
    await letGo();
  }
});
