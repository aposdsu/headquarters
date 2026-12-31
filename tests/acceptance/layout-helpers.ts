// Measurements of what fits on a screen. Widths are compared with the
// document's or a box's client width, so a scrollbar that takes up room counts.
import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";

/** How many pixels the whole page scrolls sideways. */
export const sidewaysScroll = (page: Page) =>
  page.evaluate(() => {
    const root = document.scrollingElement!;
    return root.scrollWidth - root.clientWidth;
  });

/**
 * How many pixels wider the content is than the boxes around it, from the
 * element's parent up to the page's main region: 0 when nothing has to scroll.
 */
export const overflowOfBoxes = (target: Locator) =>
  target.evaluate((el) => {
    let most = 0;
    for (let at = el.parentElement; at; at = at.parentElement) {
      most = Math.max(most, at.scrollWidth - at.clientWidth);
      if (at.tagName === "MAIN") break;
    }
    return most;
  });

/** How many lines the element's text takes. */
export const lineCount = (target: Locator) =>
  target.evaluate((el) => {
    const tops: number[] = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      if (!node.textContent!.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        // Pieces of one line differ by a few pixels at most.
        if (!tops.some((top) => Math.abs(top - rect.top) < 8)) {
          tops.push(rect.top);
        }
      }
    }
    return tops.length;
  });

/**
 * The figure of a summary box's row is right of its name, level with the
 * name's first line, not under it. Soft, so one run reports every row.
 */
export async function expectFigureBeside(box: Locator, name: string) {
  const term = box.getByRole("term").filter({ hasText: name });
  await expect(term).toBeVisible();
  const figure = term.locator("..").getByRole("definition");
  const [at, value] = [
    (await term.boundingBox())!,
    (await figure.boundingBox())!,
  ];
  expect
    .soft(value.y, `${name}: the figure starts under the name, at`)
    .toBeLessThan(at.y + at.height - 1);
  expect
    .soft(value.x, `${name}: the figure isn't right of the name`)
    .toBeGreaterThanOrEqual(at.x + at.width - 1);
}
