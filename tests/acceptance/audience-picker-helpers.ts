// Choosing account types, groups and positions for who can see an event and who
// can sign up.
import type { Page } from "@playwright/test";
import { expect } from "../support/test";
import { click, isPhone } from "./shell-helpers";

/** An option that isn't offered fails here, by name. */
const OPTION_MS = 10_000;

export const AUDIENCE_PICKER = "Search account types, groups and positions";

export async function pickAudience(page: Page, nth: number, name: string) {
  // A sheet that is still closing (the previous pick's, or a select's) blocks
  // pointer events on the page and swallows the click that opens this one.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const picker = page.getByPlaceholder(AUDIENCE_PICKER).nth(nth);
  await click(picker);
  // On a phone the sheet opens with focus on its Close button, so type into
  // the sheet's own search field when there is one.
  const sheetSearch = page.getByRole("dialog").getByRole("combobox");
  if (isPhone(page)) await expect(sheetSearch.last()).toBeVisible();
  if (await sheetSearch.count()) await sheetSearch.last().fill(name);
  else await page.keyboard.type(name);
  await page
    .getByRole("option", { name: new RegExp(name) })
    .first()
    .click({ timeout: OPTION_MS });
  const done = page.getByRole("button", { name: "Done" });
  if (isPhone(page) && (await done.isVisible())) {
    await click(done);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } else await page.keyboard.press("Escape");
}
