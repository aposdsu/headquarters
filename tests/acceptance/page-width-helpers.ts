// Where a page's top bar and content sit, for the page width specs. Not a test
// file. The numbers are the design's: the content area starts 16px right of the
// 280px sidebar on a desktop, after the 96px rail and 24px padding on a tablet,
// and 16px in on a phone, and ends the same padding short of the window.
import type { Locator, Page } from "@playwright/test";

export const SIZES = {
  wide: { width: 1920, height: 1080 },
  laptop: { width: 1440, height: 900 },
  tablet: { width: 768, height: 1024 },
  phone: { width: 390, height: 844 },
};

export const LEFT = (width: number) =>
  width >= 1024 ? 296 : width >= 768 ? 120 : 16;

export const rightMargin = (page: Page) =>
  page.evaluate(
    (width) =>
      document.documentElement.clientWidth -
      (width >= 768 && width < 1024 ? 24 : 16),
    page.viewportSize()!.width,
  );

export const near = (actual: number | null, expected: number) =>
  actual !== null && Math.abs(actual - expected) <= 2;

/**
 * The line under the element (a title or a row of tabs): the closest box around
 * it that draws a bottom border, inside the page. Null when there is none.
 */
export const lineUnder = (target: Locator) =>
  target.evaluate((el) => {
    for (let at: Element | null = el; at; at = at.parentElement) {
      if (at.tagName === "MAIN") break;
      if (parseFloat(getComputedStyle(at).borderBottomWidth) > 0) {
        const box = at.getBoundingClientRect();
        return { left: box.left, right: box.right, bottom: box.bottom };
      }
    }
    return null;
  });

/**
 * The outer edges of the bordered boxes under `below`: what the eye reads as
 * the width of a page's content. Null when nothing there is boxed.
 */
export const boxEdges = (page: Page, below: number) =>
  page.getByRole("main").evaluate((main, top) => {
    let left = Infinity;
    let right = -Infinity;
    for (const el of main.querySelectorAll("div, ul, ol, section, form")) {
      const style = getComputedStyle(el);
      const boxed = [
        style.borderTopWidth,
        style.borderLeftWidth,
        style.borderRightWidth,
      ].every((w) => parseFloat(w) > 0);
      const box = el.getBoundingClientRect();
      if (!boxed || style.visibility === "hidden") continue;
      if (box.width < 200 || box.height < 20 || box.top < top - 1) continue;
      left = Math.min(left, box.left);
      right = Math.max(right, box.right);
    }
    return right > 0 ? { left, right } : null;
  }, below);

export const round = (n: number | null | undefined) =>
  n === null || n === undefined ? "nothing" : `${Math.round(n)}px`;
