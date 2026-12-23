import { signIn } from "../support/auth";
import { getDb } from "../../server/db/index.ts";
import { chapterSettings } from "../../server/db/schema.ts";
import { test, expect } from "../support/test";
import {
  holdChapterSettings,
  keepGeneralSettings,
} from "./chapter-settings-helpers";
import { SEEDED, needsDatabase, isPhone, click, shot } from "./shell-helpers";

// The chapter's name and color in the shell. Every signed-in page shows them,
// so this runs apart from all other specs and puts back what it found.

needsDatabase();

test("Confirm chapter settings naming the chapter APO SDSU show APO SDSU App in the chapter's color", async ({
  context,
  page,
}, testInfo) => {
  const release = await holdChapterSettings(testInfo, "exclusive");
  const restore = await keepGeneralSettings();
  try {
    const color = { hex: "#0057B8", rgb: "rgb(0, 87, 184)" };
    const db = getDb();
    for (const [name, value] of [
      ["name", "APO SDSU"],
      ["color", color.hex],
    ]) {
      await db
        .insert(chapterSettings)
        .values({ name, value })
        .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
    }
    await signIn(context, SEEDED.exec);
    await page.goto("/");
    if (isPhone(page)) {
      await expect(
        page.getByRole("link", { name: "APO SDSU App, home" }),
      ).toBeVisible();
      await click(page.getByRole("button", { name: "Open menu" }));
    }
    await expect(
      page
        .getByText("APO SDSU App", { exact: true })
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
    // Something in the shell (the logo mark) is drawn in the chapter's color.
    const used = await page.evaluate((rgb) => {
      for (const el of document.querySelectorAll("*")) {
        const s = getComputedStyle(el);
        if (
          [
            s.backgroundColor,
            s.color,
            s.fill,
            s.stroke,
            s.borderTopColor,
          ].includes(rgb)
        )
          return true;
      }
      return false;
    }, color.rgb);
    expect(used, "the chapter's color is on the page").toBe(true);
    await shot(page, testInfo, "chapter-name-and-color");
  } finally {
    await restore();
    await release();
  }
});
