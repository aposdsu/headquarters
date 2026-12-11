import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";
import { click, control, isPhone } from "./37-shell-helpers";

// Helpers for the ticket 186 specs (search). Menu names are the 2026-12-09
// ones (see 37-shell-helpers.ts), not the ticket's older wording.

/** Opens search the way a person does: the sidebar's Search, or the drawer's on a phone. */
export async function openSearch(page: Page): Promise<Locator> {
  if (isPhone(page)) {
    await click(page.getByRole("button", { name: "Open menu" }));
    await click(control(page.getByRole("dialog").first(), /Search HQ/));
  } else {
    await click(control(page, /^Search/).first());
  }
  const field = page.getByRole("combobox").first();
  await expect(field).toBeVisible();
  return field;
}

/** Closes search: Escape on a desktop, Cancel on a phone. */
export async function closeSearch(page: Page) {
  if (isPhone(page)) await click(page.getByRole("button", { name: "Cancel" }));
  else await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox")).toHaveCount(0);
}

/** The filter choice (a toggle chip) by its name. */
export const choice = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

/** A result row, by its name. */
export const result = (page: Page, name: string | RegExp) =>
  page.getByRole("option", { name });

/** Every email address the seeded chapter has, to prove none is sent. */
export const EMAIL_DOMAIN = "@example.test";

/**
 * Collects the text of every response the page receives from now on, so a
 * test can check what reached the browser (pages, data and server actions alike).
 */
export function recordResponses(page: Page) {
  const bodies: Promise<string>[] = [];
  page.on("response", (r) => {
    bodies.push(r.text().catch(() => ""));
  });
  return async () => (await Promise.all(bodies)).join("\n");
}
