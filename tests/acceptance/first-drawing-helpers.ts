// A page as it is first drawn, before its own scripts have run: what a member
// sees while they're still loading. Not a test file.
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { expect } from "../support/test";

const SCRIPTS = /\/_next\/.*\.js(\?|$)/;

/**
 * Opens the address with the page's scripts held back, until `runScripts`. It
 * takes a tab of its own, because going to an address with the `page` fixture
 * checks the page at once, and a half-loaded page can't be checked. `width` is
 * the screen's, when it isn't the project's own.
 */
export async function openWithoutScripts(
  context: BrowserContext,
  path: string,
  width?: number,
) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const tab = await context.newPage();
  if (width) await tab.setViewportSize({ width, height: 844 });
  // Once any tab has run its scripts, the app's service worker answers for them
  // from its own cache, where `route` can't hold them.
  const browser = await context.newCDPSession(tab);
  await browser.send("Network.enable");
  await browser.send("Network.setBypassServiceWorker", { bypass: true });
  await tab.route(SCRIPTS, async (route) => {
    await held;
    await route.continue();
  });
  await tab.goto(path, { waitUntil: "commit" });
  // The whole page has arrived and has its styles.
  await tab.waitForLoadState("domcontentloaded");
  await tab.waitForFunction(() =>
    [
      ...document.querySelectorAll<HTMLLinkElement>("link[rel=stylesheet]"),
    ].every((link) => link.sheet),
  );
  await tab.evaluate(() => document.fonts.ready.then(() => undefined));
  return { tab, runScripts: release };
}

export const heightOf = async (box: Locator) =>
  (await box.boundingBox())!.height;

/** How far down the page something starts, however far the page is scrolled. */
export const topOf = (box: Locator) =>
  box.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);

/** Waits until a control answers, which only a page running its scripts does. */
export async function answers(control: Locator, opened: Locator) {
  await expect(async () => {
    await control.click();
    await expect(opened).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

export async function closeAgain(page: Page, opened: Locator) {
  await page.keyboard.press("Escape");
  await expect(opened).toBeHidden();
}
