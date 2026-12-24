import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db";
import { chapterSettings } from "../../server/db/schema";
import { checkAccessibility, expect, test } from "../support/test";
import { switchOn } from "../support/switches";
import { click, needsDatabase } from "./shell-helpers";
import { asSystemAdmin } from "./system-page-helpers";

// The system admin's Messages settings, and the System page's Messages box.
// What the server does with them is in message-usage.test.ts (Vitest).
//
// Other specs make groups, which follow this limit, so this file runs apart
// from all of them.
//
// Assumptions the build must meet:
// - /system/settings/messages: a radio group "Most people in a group" with
//   "Everyone in the chapter" (to start) and "A set number". The second shows a
//   field "Number of people" with a hint and the suffix "people". "Save
//   changes" saves through a Server Action and shows "Saved.".
// - The Settings list has a "Messages" row: "Groups up to everyone" or
//   "Groups up to 40 people".
// - The System page has a box headed "Messages". The browser run has no
//   Cloudflare token.
// - While the messages switch is off there is no "Messages" row, the settings
//   page is not found, and the System page has no Messages box.

const PAGE = "/system/settings/messages";

needsDatabase();
// A missing control fails the test instead of using up its whole time.
test.use({ actionTimeout: 10_000 });
// Waiting for the one system admin login counts against a test's time.
test.beforeEach(() => test.setTimeout(120_000));

const choices = (page: Page) =>
  page.getByRole("radiogroup", { name: "Most people in a group" });
const everyone = (page: Page) =>
  choices(page).getByRole("radio", { name: "Everyone in the chapter" });
const setNumber = (page: Page) =>
  choices(page).getByRole("radio", { name: "A set number" });
const number = (page: Page) =>
  page
    .getByRole("spinbutton", { name: /^Number of people/ })
    .or(page.getByRole("textbox", { name: /^Number of people/ }));
const saveButton = (page: Page) =>
  page.getByRole("button", { name: "Save changes" });
const saved = (page: Page) => page.getByText("Saved.", { exact: true });

test("Confirm the system admin sets the most people a group can have, a number out of range is refused, and everyone in the chapter can be chosen again", async ({
  page,
}, testInfo) => {
  const isLimit = eq(chapterSettings.name, "messages:group-limit");
  await asSystemAdmin(page, async () => {
    if (!switchOn("messages")) {
      await page.goto("/system/settings");
      await expect(
        page
          .getByRole("main")
          .getByRole("link", { name: /^Two-step sign-in/ })
          .first(),
      ).toBeVisible();
      await expect(page.getByRole("link", { name: /^Messages/ })).toHaveCount(
        0,
      );
      const response = await page.goto(PAGE);
      expect(response!.status()).toBe(404);
      await expect(choices(page)).toHaveCount(0);
      return;
    }
    const db = getDb();
    const before = await db.select().from(chapterSettings).where(isLimit);
    await db.delete(chapterSettings).where(isLimit);
    const summary = (text: string) =>
      expect(
        page
          .getByRole("main")
          .getByRole("link", { name: /^Messages/ })
          .filter({ hasText: text }),
      ).toBeVisible();
    try {
      await page.goto("/system/settings");
      await summary("Groups up to everyone");
      await click(
        // A computer has this link in the settings menu too.
        page
          .getByRole("main")
          .getByRole("link", { name: /^Messages/ })
          .first(),
      );
      await expect(everyone(page)).toBeChecked();
      await expect(number(page)).toBeHidden();
      await expect(page.getByRole("main")).toContainText(
        "Groups that are already bigger keep everyone, but nobody can be added.",
      );

      await click(setNumber(page));
      await expect(page.getByRole("main")).toContainText(
        "Counts everyone in the group, including the person who started it.",
      );
      await expect(
        page.getByRole("main").getByText("people", { exact: true }),
      ).toBeVisible();
      await number(page).fill("2");
      await click(saveButton(page));
      await expect(
        page.getByText("Enter a number from 3 to 500."),
      ).toBeVisible();
      await expect(number(page)).toHaveValue("2");
      await checkAccessibility(page);

      await number(page).fill("40");
      await click(saveButton(page));
      await expect(saved(page)).toBeVisible();
      await page.goto("/system/settings");
      await summary("Groups up to 40 people");
      await page.goto(PAGE);
      await expect(setNumber(page)).toBeChecked();
      await expect(number(page)).toHaveValue("40");
      await checkAccessibility(page);
      await page.screenshot({
        path: testInfo.outputPath("message-settings.png"),
        fullPage: true,
      });

      await click(everyone(page));
      await click(saveButton(page));
      await expect(saved(page)).toBeVisible();
      await page.goto("/system/settings");
      await summary("Groups up to everyone");
    } finally {
      await db.delete(chapterSettings).where(isLimit);
      if (before.length) await db.insert(chapterSettings).values(before);
    }
  });
});

test("Confirm the System page's Messages box says HQ can't read Cloudflare's numbers yet", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    const box = page.locator("#messages");
    if (!switchOn("messages")) {
      // A whole load, so a box that streams in late would be there by now.
      await page.goto("/system");
      await expect(page.locator("#backups")).toBeVisible();
      await expect(box).toHaveCount(0);
      return;
    }
    await expect(box).toContainText("HQ can't read Cloudflare's numbers yet.");
    await checkAccessibility(page);
    await page.screenshot({
      path: testInfo.outputPath("system-page-messages.png"),
      fullPage: true,
    });
  });
});
