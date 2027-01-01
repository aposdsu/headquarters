// Helpers for the Profiles tab specs (/reports/profiles).
//
// Assumed markup (everything is found by role and visible text):
// - "Missing fields" and "Email bounces" are regions named by their headings,
//   each with its count beside the heading; on desktop each holds a table, on phones a list, and a
//   member's row or item holds a link to their profile;
// - "Show" is a select (a native one or one that opens a list) in the "Missing
//   fields" region, its options read "Any field" (no count: the heading's count
//   says it), then one per field with its count, "Major (9)";
// - "Show all" (named like "Show all 14 in Missing fields") and "Fix in
//   Membership" are links or buttons in their region.
//
// The lists cover the whole chapter and the database is shared, so a test finds
// only the members it made.
import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";
import { query } from "./officer-table-helpers";
import { makeMember, tag } from "./roster-helpers";
import { click, control, isPhone } from "./shell-helpers";

export const PROFILES = "/reports/profiles";
export const PHONE = "+1 (555) 010-0000";

export const main = (page: Page) => page.getByRole("main");
export const missingBox = (page: Page) =>
  main(page).getByRole("region", { name: /^Missing fields/ });
export const bouncesBox = (page: Page) =>
  main(page).getByRole("region", { name: /^Email bounces/ });

/** The rows that are members: not the table's headings or "Show all". */
export const memberRows = (page: Page, box: Locator) =>
  box
    .getByRole(isPhone(page) ? "listitem" : "row")
    .filter({ has: page.getByRole("link") })
    .filter({ hasNotText: /Show all|Fix in Membership/ });

export const rowFor = (
  page: Page,
  box: Locator,
  member: { lastName: string },
) => memberRows(page, box).filter({ hasText: member.lastName });

export const showAllIn = (box: Locator) =>
  control(box, /^Show all [\d,]+ in (Missing fields|Email bounces)$/);

/** Shows every row of a box that has more than it starts with. */
export async function showAll(page: Page, box: Locator) {
  await expect(memberRows(page, box).first()).toBeVisible();
  const all = showAllIn(box);
  if (await all.count()) await click(all);
  await expect(all).toHaveCount(0);
}

/** The words of the options "Show" offers, in order. */
export async function fieldOptions(page: Page): Promise<string[]> {
  const select = missingBox(page).getByRole("combobox", { name: "Show" });
  await expect(select).toBeVisible();
  if ((await select.evaluate((el) => el.tagName)) === "SELECT") {
    return (await select.locator("option").allInnerTexts()).map((o) =>
      o.trim(),
    );
  }
  await click(select);
  await expect(page.getByRole("option").first()).toBeVisible();
  const words = await page.getByRole("option").allInnerTexts();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("option")).toHaveCount(0);
  return words.map((o) => o.trim());
}

/** Chooses the option of "Show" whose words match. */
export async function chooseField(page: Page, option: RegExp) {
  const select = missingBox(page).getByRole("combobox", { name: "Show" });
  if ((await select.evaluate((el) => el.tagName)) === "SELECT") {
    const words = await select.locator("option").allInnerTexts();
    const label = words.find((w) => option.test(w.trim()));
    expect(label, String(option)).toBeTruthy();
    await select.selectOption({ label: label! });
    return;
  }
  await click(select);
  await click(page.getByRole("option", { name: option }));
}

export const bounce = (memberId: string, at = "2026-10-13T18:00:00Z") =>
  query("update members set email_bounced_at = $2 where id = $1", [
    memberId,
    at,
  ]);

/**
 * A member with a phone, an email and a birthday (some specs have the chapter
 * ask for birthdays for a while), and one with no phone.
 */
export async function completeMember(who: string, typeId?: string) {
  return makeMember({
    lastName: `${who}${tag()}`,
    phone: PHONE,
    birthday: [3, 18],
    typeId,
  });
}

export async function memberWithoutPhone(who: string, typeId?: string) {
  return makeMember({
    lastName: `${who}${tag()}`,
    birthday: [3, 18],
    typeId,
  });
}

export async function fieldId(key: string) {
  const [row] = await query<{ id: string }>(
    "select id from profile_fields where key = $1",
    [key],
  );
  return row!.id;
}
