// Helpers for the member filter specs (the Filter panel on the Members page and
// on the officer table). Each test makes its own members, account types,
// positions and officer, with names no other test uses.
//
// Assumed markup (everything is found by role and visible text):
// - Filter is a button named "Filter" (with its counter, "Filter 2"); its panel
//   is role="dialog" (a popover on tablet and desktop, a sheet on phones);
// - PNM class, Position and Status are comboboxes with search: the field is a
//   text input you type into, or a button that opens a list or sheet with a
//   search field in it; each result is an option named by its label, and
//   choosing one adds it to the ones already chosen;
// - Family and Saved filters are selects, and each yes-or-no filter is a
//   checkbox;
// - on a phone the sheet's green button reads "Show N members" (or "Done"), and
//   a picker's sheet has "Done"; Escape closes either way.
import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { positions } from "../../server/db/schema.ts";
import { seedGroups } from "../../server/db/seed.ts";
import { expect } from "../support/test";
import { escapeRegExp } from "./shared-files-helpers";
import { query } from "./officer-table-helpers";
import { LAST_TERM, THIS_TERM } from "./roster-helpers";
import { optionTexts } from "./select-helpers";
import { click, isPhone } from "./shell-helpers";

export const filterButton = (page: Page) =>
  page.getByRole("button", { name: /^Filter/ });

/** Opens the Filter panel, and returns it. */
export async function openFilter(page: Page) {
  await click(filterButton(page));
  const panel = page.getByRole("dialog").first();
  await expect(panel).toBeVisible();
  return panel;
}

/** Opens the panel when it isn't open, so choosing several things in a row works on a sheet that closes itself. */
export async function ensureOpen(page: Page) {
  if ((await page.getByRole("dialog").count()) === 0) await openFilter(page);
}

/** Applies and closes the panel: the sheet's green button on a phone, Escape elsewhere. */
export async function applyFilter(page: Page) {
  const show = page.getByRole("button", { name: /^(Show \d+ members?|Done)$/ });
  if (isPhone(page) && (await show.count())) await click(show.last());
  await expect(async () => {
    if (await page.getByRole("dialog").count())
      await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 500 });
  }).toPass();
}

/** Types into a combobox's search: the field itself, or the search in the list or sheet it opens. */
export async function searchIn(page: Page, field: Locator, text: string) {
  if ((await field.evaluate((el) => el.tagName)) === "INPUT") {
    await field.fill(text);
    return;
  }
  await click(field);
  const focused = page.locator("input:focus, textarea:focus");
  if (await focused.count()) {
    await focused.first().fill(text);
    return;
  }
  const sheet = page.getByRole("dialog").last();
  await sheet
    .getByRole("searchbox")
    .or(sheet.getByRole("combobox", { name: /search/i }))
    .or(sheet.getByRole("textbox"))
    .first()
    .fill(text);
}

export const option = (page: Page, name: string) =>
  page.getByRole("option", { name, exact: true });

/**
 * The member picker's row for an account type, group, position or saved filter.
 * Its accessible name is the name and then the row's line, so match the start,
 * ending at a space so that one name can't match a longer one.
 */
export const pickerRow = (page: Page, name: string) =>
  page.getByRole("option", {
    name: new RegExp(`^${escapeRegExp(name)}( |$)`),
  });

/** Chooses each of these in a combobox with search, one after the other. */
export async function chooseMany(page: Page, label: string, names: string[]) {
  for (const name of names) {
    await ensureOpen(page);
    const field = page
      .getByRole("dialog")
      .first()
      .getByRole("combobox", { name: new RegExp(`^${label}`) });
    await searchIn(page, field, name);
    await click(option(page, name));
    const done = page.getByRole("dialog").last().getByRole("button", {
      name: "Done",
      exact: true,
    });
    if (isPhone(page) && (await done.isVisible())) await click(done);
  }
}

/** Chooses one option in a select, matching the option's text rather than all of it. */
export async function chooseIn(page: Page, field: Locator, text: string) {
  if ((await field.evaluate((el) => el.tagName)) === "SELECT") {
    const label = await field
      .locator("option")
      .filter({ hasText: text })
      .first()
      .innerText();
    await field.selectOption({ label });
    return;
  }
  await click(field);
  await click(page.getByRole("option", { name: new RegExp(text) }).first());
}

/** What a select or combobox offers, without choosing anything. */
export async function offered(page: Page, field: Locator) {
  if ((await field.evaluate((el) => el.tagName)) === "SELECT") {
    return (await field.locator("option").allInnerTexts()).map((t) => t.trim());
  }
  return optionTexts(field);
}

export async function makePosition(name: string) {
  const [row] = await getDb()
    .insert(positions)
    .values({ groupId: seedGroups.service.id, name })
    .returning({ id: positions.id });
  return row!.id;
}

/** Gives a member a position this term. */
export const hold = (positionId: string, memberId: string) =>
  query(
    "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
    [positionId, memberId, THIS_TERM],
  );

/** Gives a member a status last term too, which makes their PNM class Spring 2026. */
export const sinceSpring = (memberId: string, typeId: string) =>
  query(
    "insert into member_account_types (member_id, term_id, account_type_id) values ($1, $2, $3)",
    [memberId, LAST_TERM, typeId],
  );

/** How far apart the Filter button and its open panel are, as the page shows them now. */
export async function gap(page: Page) {
  const button = (await filterButton(page).boundingBox())!;
  const panel = (await page.getByRole("dialog").first().boundingBox())!;
  return {
    below: panel.y - (button.y + button.height),
    right: panel.x + panel.width - (button.x + button.width),
  };
}

/** Scrolls every scrolling area of the page (not the panel) down. */
export function scrollPage(page: Page, by: number) {
  return page.evaluate((px) => {
    for (const el of [
      document.scrollingElement,
      ...document.querySelectorAll("*"),
    ]) {
      if (
        el &&
        !el.closest("[role=dialog]") &&
        el.scrollHeight > el.clientHeight + 50 &&
        getComputedStyle(el).overflowY !== "hidden"
      ) {
        el.scrollTop += px;
      }
    }
  }, by);
}

/**
 * The geometry and closing rules of the Filter panel: a popover directly under
 * the button, 4px below it and right-aligned, tied to it while the page
 * scrolls, closed by Filter again, Escape or a click outside; a sheet on phones.
 */
export async function expectPanelPlacement(page: Page) {
  const panel = page.getByRole("dialog");
  if (isPhone(page)) {
    await openFilter(page);
    const viewport = page.viewportSize()!;
    await expect
      .poll(async () => {
        const box = (await panel.first().boundingBox())!;
        return {
          full: box.x <= 1 && box.width >= viewport.width - 2,
          atBottom: Math.abs(box.y + box.height - viewport.height) <= 2,
        };
      })
      .toEqual({ full: true, atBottom: true });
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    return;
  }

  await openFilter(page);
  const tied = async () => {
    const g = await gap(page);
    return Math.max(Math.abs(g.below - 4), Math.abs(g.right));
  };
  // Opening animates, so wait for it to settle in place.
  await expect.poll(tied).toBeLessThanOrEqual(1);
  await scrollPage(page, 150);
  await expect.poll(tied).toBeLessThanOrEqual(1);
  await scrollPage(page, 400);
  await expect.poll(tied).toBeLessThanOrEqual(1);
  await scrollPage(page, -2000);

  await click(filterButton(page));
  await expect(panel).toHaveCount(0);
  await openFilter(page);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await openFilter(page);
  await page.getByRole("heading", { level: 1 }).click();
  await expect(panel).toHaveCount(0);
}
