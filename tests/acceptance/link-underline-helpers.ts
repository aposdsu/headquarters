// A link inside a sentence has to be told apart from the words around it by
// more than its colour.
import type { Locator, Page } from "@playwright/test";
import { checkAccessibility, expect } from "../support/test";

/**
 * The link is underlined, and axe passes the page as it stands in light and in
 * dark. The underline is asserted too, since axe only compares a link with its
 * sentence when the other words are longer than the link.
 */
export async function expectUnderlined(page: Page, link: Locator) {
  await expect(link).toHaveCSS("text-decoration-line", "underline");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
  }
  await page.emulateMedia({ colorScheme: null });
}
