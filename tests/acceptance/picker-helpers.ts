// Moving through a picker's results with the arrow keys. The field names the
// highlighted row with aria-activedescendant, and a keyboard user has to see
// that row to know what Enter will choose.
import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";

/**
 * Waits for the row at this place (from 0) to be highlighted, then checks it's
 * wholly in sight: not cut off by the list's own scrolling or by the window.
 */
export async function expectHighlighted(
  page: Page,
  field: Locator,
  place: number,
) {
  await expect(field).toHaveAttribute(
    "aria-activedescendant",
    new RegExp(`-${place}$`),
  );
  const id = await field.getAttribute("aria-activedescendant");
  const row = page.locator(`[id="${id}"]`);
  // A hair under 1, for rows that start on a fraction of a pixel.
  await expect(row).toBeInViewport({ ratio: 0.99 });
  return row;
}

/** Presses an arrow key from one place to another, the highlight seen at each. */
export async function arrowTo(
  page: Page,
  field: Locator,
  from: number,
  to: number,
) {
  const step = to > from ? 1 : -1;
  for (let place = from + step; place !== to + step; place += step) {
    await page.keyboard.press(step > 0 ? "ArrowDown" : "ArrowUp");
    await expectHighlighted(page, field, place);
  }
}
