import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";

// For the tests that a toast appearing or going leaves the screen as it was.

/** The page's scroll, and where each of these sits on screen. */
export async function places(page: Page, targets: Locator[]) {
  return {
    scrollY: await page.evaluate(() => window.scrollY),
    tops: await Promise.all(
      targets.map(async (t) => Math.round((await t.boundingBox())!.y)),
    ),
  };
}

/** Long enough for a toast to slide in and a smooth scroll to finish. */
export const settle = (page: Page) => page.waitForTimeout(1000);

/**
 * That the toast came up over where `target` was, so there was something a
 * scroll could have been for.
 */
export async function expectCameUpOver(
  toast: Locator,
  target: { x: number; y: number; width: number; height: number },
) {
  const box = (await toast.boundingBox())!;
  expect(target.y + target.height).toBeGreaterThan(box.y);
  expect(target.y).toBeLessThan(box.y + box.height);
  expect(target.x + target.width).toBeGreaterThan(box.x);
  expect(target.x).toBeLessThan(box.x + box.width);
}
