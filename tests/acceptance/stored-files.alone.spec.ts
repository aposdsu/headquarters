import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { chapterSettings } from "../../server/db/schema.ts";
import { expect } from "../support/test";
import { click, needsDatabase, shot } from "./shell-helpers";
import { holdChapterSettings } from "./chapter-settings-helpers";
import { asSystemAdmin, test } from "./system-page-helpers";
import {
  entries,
  openFiles,
  rowMenu,
  seedFile,
  tag,
  tidy,
} from "./stored-files-helpers";

// The chapter logo on the Stored files page. The current logo is a chapter-wide
// setting (chapter_settings logoFileKey), so this test is alone and puts it back.
// See stored-files.spec.ts for what the screens are assumed to be named.

needsDatabase();

test("Confirm the current logo can't be selected, says to change it in Chapter settings, and its menu holds only Open", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const release = await holdChapterSettings(testInfo, "exclusive");
  const t = tag();
  const db = getDb();
  const [before] = await db
    .select({ value: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, "logoFileKey"));
  try {
    const logo = await seedFile(t, "logo", {
      belongsToType: "chapter-settings",
      belongsToId: "chapter",
      object: true,
    });
    await db
      .insert(chapterSettings)
      .values({ name: "logoFileKey", value: logo.key })
      .onConflictDoUpdate({
        target: chapterSettings.name,
        set: { value: logo.key },
      });
    await asSystemAdmin(page, async () => {
      await openFiles(page, "Chapter settings");
      // An earlier logo may be listed too; the current one is in use.
      const row = entries(page, "Chapter settings")
        .filter({ hasText: "In use" })
        .first();
      await expect(row).toContainText("In use");
      await expect(
        row.getByRole("link", { name: "Chapter settings" }),
      ).toHaveAttribute("href", "/settings/chapter/general");
      const checkbox = row.getByRole("checkbox");
      await expect(checkbox).toBeDisabled();
      await checkbox.hover({ force: true });
      await expect(
        page.getByText("Change it in Chapter settings."),
      ).toBeVisible();
      await click(rowMenu(row));
      const items = page.getByRole("menuitem");
      await expect(items).toHaveCount(1);
      await expect(items.first()).toHaveText("Open");
      await expect(items.first()).toHaveAttribute(
        "href",
        "/settings/chapter/general",
      );
      await shot(page, testInfo, "stored-files-locked-logo");
      await page.keyboard.press("Escape");
      await expect(items).toHaveCount(0);
    });
  } finally {
    if (before)
      await db
        .update(chapterSettings)
        .set({ value: before.value })
        .where(eq(chapterSettings.name, "logoFileKey"));
    else
      await db
        .delete(chapterSettings)
        .where(eq(chapterSettings.name, "logoFileKey"));
    await tidy(t);
    await release();
  }
});
