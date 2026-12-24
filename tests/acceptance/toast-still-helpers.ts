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

/**
 * Waits until the page has stopped scrolling and, when one is given, the toast
 * has finished sliding in: neither has moved over several frames.
 */
export async function settle(page: Page, toast?: Locator) {
  const shown = toast ? await toast.elementHandle() : null;
  await page.evaluate(
    (el) =>
      new Promise<void>((done, fail) => {
        const from = performance.now();
        let first: number[] = [];
        let still = 0;
        const look = () => {
          const now = [window.scrollY, el?.getBoundingClientRect().top ?? 0];
          // A toast that isn't mounted yet has still to start sliding.
          const same =
            (!el || el.getAttribute("data-mounted") === "true") &&
            now.every((v, i) => Math.abs(v - (first[i] ?? NaN)) < 0.5);
          if (same) still++;
          else {
            first = now;
            still = 0;
          }
          if (still >= 15) done();
          else if (performance.now() - from > 3000)
            fail(new Error("The page or the toast is still moving."));
          else requestAnimationFrame(look);
        };
        look();
      }),
    shown,
  );
}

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
