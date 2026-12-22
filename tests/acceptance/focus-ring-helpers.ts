import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";

/**
 * The focus rings showing around the keyboard's place: each outline from the
 * focused element up to the page, as "its own" or "around it". There should be
 * exactly one.
 */
export const focusRings = (page: Page) =>
  page.evaluate(() => {
    const rings: ("its own" | "around it")[] = [];
    const focused = document.activeElement;
    for (let el = focused; el && el !== document.body; el = el.parentElement) {
      const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(el);
      if (
        outlineStyle !== "none" &&
        parseFloat(outlineWidth) > 0 &&
        outlineColor !== "rgba(0, 0, 0, 0)"
      )
        rings.push(el === focused ? "its own" : "around it");
    }
    return rings;
  });

/** Puts the focus on a button or link the way a keyboard does. */
export async function reachByKeyboard(page: Page, target: Locator) {
  await target.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(target).not.toBeFocused();
  await page.keyboard.press("Tab");
  await expect(target).toBeFocused();
}
