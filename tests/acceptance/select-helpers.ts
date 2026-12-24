// Reading and choosing from a list a field opens (a select or a time field).
// A list takes a moment to open and to close, so these wait for both: an early
// read finds nothing, or the list that was open before, and an Escape sent
// before the list is there leaves it open, hiding the rest of the page from
// role queries.
import type { Locator } from "@playwright/test";
import { expect } from "../support/test";
import { click } from "./shell-helpers";

/** Opens the field's list and returns that list alone, once it has options. */
export async function openList(field: Locator): Promise<Locator> {
  // An open list hides the field from role queries, so hold on to the element.
  const element = await field.elementHandle();
  await click(field);
  let id: string | null = null;
  await expect
    .poll(async () => {
      const open = (await element!.getAttribute("aria-expanded")) === "true";
      id = open ? await element!.getAttribute("aria-controls") : null;
      return id;
    }, "the field's list opens")
    .toBeTruthy();
  const list = field.page().locator(`[id="${id}"]`);
  await expect(list.getByRole("option").first()).toBeVisible();
  return list;
}

/** What the field's list offers, choosing nothing. Leaves the list closed. */
export async function optionTexts(field: Locator): Promise<string[]> {
  // A native select's list is the browser's own, so its options are read where
  // they are instead of opening it.
  if ((await field.evaluate((el) => el.tagName)) === "SELECT") {
    const options = await field.locator("option").allInnerTexts();
    return options.map((t) => t.trim());
  }
  const list = await openList(field);
  const texts = await list.getByRole("option").allInnerTexts();
  await field.page().keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  return texts.map((t) => t.trim());
}
