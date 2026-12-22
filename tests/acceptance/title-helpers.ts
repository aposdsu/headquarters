import type { Page } from "@playwright/test";
import { expect } from "../support/test";

// The tab's title on pages that may find their record gone. A second title
// element can leave the tab showing either one, so there must be exactly one.

export const GONE_HEADING = "This is no longer available";
export const GONE_TITLE = "No longer available";

/** Call once the page's content is up: its title is this one and no other. */
export async function expectOnlyTitle(page: Page, title: string) {
  const titles = () =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll("title"), (t) => t.textContent),
    );
  // A title can arrive after the content does.
  await page.waitForLoadState("networkidle");
  await expect.poll(titles).toEqual([title]);
  await page.waitForTimeout(500);
  expect(await titles()).toEqual([title]);
  await expect(page).toHaveTitle(title);
}

/** The not-found page is up, under its own title and no other. */
export async function expectGonePage(page: Page) {
  await expect(page.getByRole("heading", { name: GONE_HEADING })).toBeVisible();
  await expectOnlyTitle(page, GONE_TITLE);
}
