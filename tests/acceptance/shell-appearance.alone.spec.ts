import { randomUUID } from "node:crypto";
import { signIn } from "../support/auth";
import { getDb } from "../../server/db/index.ts";
import { chapterSettings } from "../../server/db/schema.ts";
import {
  lockMenuSettings,
  saveMenuSettings,
} from "../../server/menu-settings.ts";
import { test, expect } from "../support/test";
import {
  holdChapterSettings,
  keepGeneralSettings,
} from "./chapter-settings-helpers";
import { boxOf, cutShort, inside, seen } from "./large-text-helpers";
import { lineCount } from "./layout-helpers";
import { SEEDED, needsDatabase, isPhone, click, shot } from "./shell-helpers";

// The chapter's name, color and menu links in the shell. Every signed-in page
// shows them, so this runs apart from all other specs and puts back what it
// found.

needsDatabase();

test("Confirm chapter settings naming the app APO SDSU App call the home link and phone menu APO SDSU App, in the chapter's color", async ({
  context,
  page,
}, testInfo) => {
  const release = await holdChapterSettings(testInfo, "exclusive");
  const restore = await keepGeneralSettings();
  try {
    const color = { hex: "#0057B8", rgb: "rgb(0, 87, 184)" };
    const db = getDb();
    for (const [name, value] of [
      ["appName", "APO SDSU App"],
      ["color", color.hex],
    ]) {
      await db
        .insert(chapterSettings)
        .values({ name, value })
        .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
    }
    await signIn(context, SEEDED.exec);
    await page.goto("/");
    const home = page.getByRole("link", { name: "APO SDSU App, home" });
    await expect(home).toBeVisible();
    if (isPhone(page)) {
      await click(page.getByRole("button", { name: "Open menu" }));
      await expect(
        page
          .getByText("APO SDSU App", { exact: true })
          .filter({ visible: true })
          .first(),
      ).toBeVisible();
    } else {
      // The desktop sidebar shows the logo mark alone.
      await expect(
        page.getByRole("navigation", { name: "Menu" }),
      ).not.toContainText("APO SDSU App");
    }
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

test("Confirm a chapter link's long name wraps in the sidebar and shows in full at normal text size", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Desktop rules");
  const release = await holdChapterSettings(testInfo, "exclusive");
  // The longest a link's name can be, near enough, in wide letters.
  const link = {
    id: randomUUID() as string,
    name: "NEW MEMBER HANDBOOK AND FORMS",
    url: "https://example.org/handbook",
  };
  const changeLinks = (change: (links: (typeof link)[]) => (typeof link)[]) =>
    getDb().transaction(async (tx) => {
      const settings = await lockMenuSettings(tx);
      await saveMenuSettings(tx, {
        ...settings,
        links: change(settings.links),
      });
    });
  try {
    await changeLinks((links) => [...links, link]);
    await signIn(context, SEEDED.exec);
    await page.goto("/");
    const item = page
      .getByRole("navigation", { name: "Menu" })
      .getByRole("link", { name: new RegExp(link.name) });
    await item.scrollIntoViewIfNeeded();
    await shot(page, testInfo, "long-chapter-link");
    expect.soft(await cutShort(item), "the name is cut short").toEqual([]);
    expect
      .soft(
        await lineCount(item.getByText(link.name)),
        "the name takes more than one line",
      )
      .toBeGreaterThan(1);
    const words = (await seen(item, "text"))!;
    expect
      .soft(inside(words, await boxOf(item)), "the name stays in its item")
      .toBe(true);
  } finally {
    await changeLinks((links) => links.filter((l) => l.id !== link.id));
    await release();
  }
});
