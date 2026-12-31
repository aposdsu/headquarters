import {
  chromium,
  type Browser,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from "@playwright/test";
import { expect } from "../support/test";
import { baseURL } from "../support/ports";
import { sidewaysScroll } from "./layout-helpers";

// Text enlarged to twice its size, in the two ways people do it:
// - "browser": the browser's own text size. Breakpoints are in rem, so they
//   move with it, and only a browser started with the setting has it;
// - "page": the page's root text alone. Breakpoints stay where they were.
export type LargeText = "browser" | "page";

/** A browser and one context at that screen size; close it with `close`. */
export async function largeTextBrowser(
  how: LargeText,
  options: BrowserContextOptions,
) {
  const browser: Browser = await chromium.launch({
    args: how === "browser" ? ["--blink-settings=defaultFontSize=32"] : [],
  });
  try {
    // A browser a test starts itself doesn't get the suite's address.
    const context = await browser.newContext({ baseURL, ...options });
    return { context, close: () => browser.close().catch(() => {}) };
  } catch (error) {
    await browser.close().catch(() => {});
    throw error;
  }
}

/** Call once the page is showing: enlarges it if need be, and checks the text is twice its size. */
export async function enlarge(page: Page, how: LargeText) {
  if (how === "page") {
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
  }
  await expect
    .poll(() =>
      page.evaluate(() => getComputedStyle(document.documentElement).fontSize),
    )
    .toBe("32px");
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done)),
    );
  });
}

export type Rect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

/**
 * What can be seen of an element: the box around it and everything inside it,
 * less whatever a box that hides its overflow cuts away. Text for screen
 * readers only is left out. `text` measures the words alone.
 */
export const seen = (target: Locator, what: "all" | "text" = "all") =>
  target.evaluate((root, only) => {
    const readerOnly = (el: Element | null) => {
      for (let at = el; at; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (style.position === "absolute" && at.clientWidth <= 1) return true;
        if (style.visibility === "hidden") return true;
      }
      return false;
    };
    let union: Rect | null = null;
    const add = (rect: DOMRect, from: Element | null) => {
      let { left, top, right, bottom } = rect;
      for (let at = from; at; at = at.parentElement) {
        if (getComputedStyle(at).overflowX === "visible") continue;
        const box = at.getBoundingClientRect();
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }
      if (right - left <= 0 || bottom - top <= 0) return;
      union = union
        ? {
            left: Math.min(union.left, left),
            top: Math.min(union.top, top),
            right: Math.max(union.right, right),
            bottom: Math.max(union.bottom, bottom),
          }
        : { left, top, right, bottom };
    };
    if (only === "all") {
      for (const el of [root, ...root.querySelectorAll("*")]) {
        if (!readerOnly(el)) add(el.getBoundingClientRect(), el.parentElement);
      }
    }
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      if (!node.textContent!.trim() || readerOnly(node.parentElement)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) add(rect, node.parentElement);
    }
    return union as Rect | null;
  }, what);

/**
 * The words of an element that are cut off: past the side of a box that
 * doesn't let them show, or past the top or bottom of one that hides them.
 * Being scrolled out of view up or down doesn't count.
 */
export const cutShort = (target: Locator) =>
  target.evaluate((root) => {
    const cut: string[] = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const words = node.textContent!.trim();
      if (!words) continue;
      const parent = node.parentElement!;
      if (
        getComputedStyle(parent).position === "absolute" &&
        parent.clientWidth <= 1
      )
        continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        for (let at: Element | null = parent; at; at = at.parentElement) {
          const style = getComputedStyle(at);
          const box = at.getBoundingClientRect();
          const sides =
            style.overflowX !== "visible" &&
            (rect.left < box.left - 1 || rect.right > box.right + 1);
          const ends =
            (style.overflowY === "hidden" || style.overflowY === "clip") &&
            (rect.top < box.top - 3 || rect.bottom > box.bottom + 3);
          if (sides || ends) {
            cut.push(words);
            return cut;
          }
        }
      }
    }
    return cut;
  });

export const overlaps = (a: Rect, b: Rect) =>
  a.left < b.right - 1 &&
  b.left < a.right - 1 &&
  a.top < b.bottom - 1 &&
  b.top < a.bottom - 1;

export const inside = (a: Rect, box: Rect) =>
  a.left >= box.left - 1 &&
  a.right <= box.right + 1 &&
  a.top >= box.top - 1 &&
  a.bottom <= box.bottom + 1;

/** The pairs of these that overlap, as "one and other". */
export function overlapping(items: [name: string, rect: Rect][]) {
  return items.flatMap(([name, a], i) =>
    items
      .slice(i + 1)
      .filter(([, b]) => overlaps(a, b))
      .map(([other]) => `${name} and ${other}`),
  );
}

export const boxOf = async (target: Locator): Promise<Rect> => {
  const box = (await target.boundingBox())!;
  return {
    left: box.x,
    top: box.y,
    right: box.x + box.width,
    bottom: box.y + box.height,
  };
};

/**
 * The words of an element that are split over two or more lines although a
 * line of their block has room for them whole. A word longer than its whole
 * line has to break, so it isn't counted.
 */
export const splitWords = (target: Locator) =>
  target.evaluate((root) => {
    const split: string[] = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const parent = node.parentElement!;
      if (
        getComputedStyle(parent).position === "absolute" &&
        parent.clientWidth <= 1
      )
        continue;
      // The line is as wide as the row around the words: the box itself can be
      // squeezed to a letter wide.
      const line = parent.closest("dl > div, h2, a, button") ?? parent;
      const style = getComputedStyle(line);
      const room =
        line.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight);
      for (const word of node.textContent!.matchAll(/[^\s-]+/g)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        const lines = new Set(rects.map((r) => Math.round(r.top / 8)));
        const length = rects.reduce((sum, r) => sum + r.width, 0);
        if (lines.size > 1 && length <= room) split.push(word[0]);
      }
    }
    return split;
  });

/**
 * No word in any of these boxes is split or cut, and the page doesn't scroll
 * sideways. Soft, so one run reports every box that is wrong.
 */
export async function expectWholeWords(
  page: Page,
  boxes: [name: string, box: Locator][],
) {
  for (const [name, box] of boxes) {
    expect
      .soft(await splitWords(box), `${name}: words split between lines`)
      .toEqual([]);
    expect.soft(await cutShort(box), `${name}: words cut off`).toEqual([]);
  }
  expect
    .soft(await sidewaysScroll(page), "the page scrolls sideways by")
    .toBeLessThanOrEqual(0);
}

/**
 * Summary boxes on a tablet with larger text: one under another, each the
 * whole width of its column, no word split or cut, and nothing to scroll to
 * sideways. Soft, so one run reports every box that is wrong.
 */
export async function expectStackedBoxes(
  page: Page,
  column: Locator,
  boxes: [name: string, box: Locator][],
) {
  const width = (await boxOf(column)).right - (await boxOf(column)).left;
  let above: Rect | null = null;
  for (const [name, box] of boxes) {
    const at = await boxOf(box);
    expect
      .soft(
        Math.abs(at.right - at.left - width),
        `${name}: short of the whole width by`,
      )
      .toBeLessThanOrEqual(1);
    if (above) {
      expect
        .soft(at.top, `${name}: starts under the box before it`)
        .toBeGreaterThanOrEqual(above.bottom - 1);
    }
    above = at;
  }
  await expectWholeWords(page, boxes);
}
