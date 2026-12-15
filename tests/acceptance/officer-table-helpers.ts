// Helpers for the officer table specs (the Members tab of Membership). Every
// test makes its own officer, account type and members, with names no other
// test uses, and narrows the table to them with the search field, so parallel
// tests never share anything and nothing seeded is changed.
//
// Assumed markup (everything is found by role and visible text):
// - the table is a real table with column headers; a member's row holds a link
//   named by their full name;
// - in "Edit table", an editable cell holds one control (a textbox, or a
//   combobox that is a native select or opens a list), and a read-only cell
//   holds none;
// - Filter, Columns and Edit… open a dialog (popover or sheet) with
//   role="dialog";
// - in the Columns panel each column is a checkbox named by the column, and a
//   chosen one has a drag handle button named "Reorder <column>" (Space picks
//   it up, the arrows move it, Space drops it);
// - a filter row added by "Add a filter" has comboboxes named "Column" and
//   "Condition" and a textbox named "Value".
import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { grantOnly } from "./invitations-helpers";
import {
  makeAccountType,
  makeMember,
  searchField,
  tag,
} from "./roster-helpers";
import { click } from "./shell-helpers";

export const TABLE = "/members/manage";

export const STARTING_COLUMNS = [
  "Name",
  "Status",
  "Position",
  "PNM class",
  "Email",
  "Phone",
  "Last signed in",
];

export const main = (page: Page) => page.getByRole("main");

export const query = async <T extends Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
) => (await getDb().$client.query<T>(text, values)).rows;

/** An officer with these permissions and no others. */
export async function officerWith(...permissions: string[]) {
  const officer = await makeMember({
    lastName: `Officer${tag()}`,
    signIn: true,
  });
  for (const p of permissions) await grantOnly(officer.id, p);
  return officer;
}

export const revoke = (memberId: string, permission: string) =>
  query(
    `delete from grants where member_id = $1 and role_id in
       (select role_id from role_permissions where permission = $2)`,
    [memberId, permission],
  );

/** An account type at a given place in the chapter's graduation order. */
export async function typeAt(name: string, place: number) {
  const type = await makeAccountType(name);
  await query("update account_types set sort_order = $2 where id = $1", [
    type.id,
    place,
  ]);
  return type;
}

export async function openTable(page: Page, search?: string) {
  await page.goto(TABLE);
  await expect(
    page.getByRole("heading", { name: "Membership", level: 1 }),
  ).toBeVisible();
  await expect(main(page).getByRole("table")).toBeVisible();
  if (search) await searchField(page).fill(search);
}

export async function signInAndOpen(
  page: Page,
  officer: { email: string },
  search?: string,
) {
  await signIn(page.context(), officer.email);
  await openTable(page, search);
}

/** A member's row, by the link with their name. */
export const row = (page: Page, name: string): Locator =>
  main(page)
    .getByRole("row")
    .filter({ has: page.getByRole("link", { name, exact: true }) });

export async function headers(page: Page) {
  const texts = await main(page).getByRole("columnheader").allInnerTexts();
  return texts.map((t) => t.trim());
}

/** A member's cell under a column header. */
export async function cell(page: Page, name: string, column: string) {
  await expect(row(page, name)).toBeVisible();
  const at = (await headers(page)).indexOf(column);
  expect(at, `a "${column}" column`).toBeGreaterThanOrEqual(0);
  const r = row(page, name);
  return r.getByRole("cell").or(r.getByRole("rowheader")).nth(at);
}

/** The given members' names, in the order their rows show. */
export async function order(page: Page, names: string[]) {
  const texts = await main(page).getByRole("row").allInnerTexts();
  return names
    .map((n) => ({ n, at: texts.findIndex((t) => t.includes(n)) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.n);
}

/** Chooses an option in a native select or in a control that opens a list. */
export async function pick(control: Locator, option: string) {
  if ((await control.evaluate((el) => el.tagName)) === "SELECT") {
    await control.selectOption({ label: option });
    return;
  }
  await click(control);
  await click(control.page().getByRole("option", { name: option }));
}

export async function startEditing(page: Page) {
  await click(page.getByRole("button", { name: "Edit table" }));
  await expect(page.getByText("Editing", { exact: true })).toBeVisible();
}

export const saveButton = (page: Page) =>
  page.getByRole("button", { name: /^Save (changes|\d+ changes?)$/ });

export async function openPanel(page: Page, name: "Filter" | "Columns") {
  await click(page.getByRole("button", { name: new RegExp(`^${name}`) }));
  const panel = page.getByRole("dialog");
  await expect(panel).toBeVisible();
  return panel;
}

/** Closes whatever is open over the table, so the rows are reachable again. */
export async function closePanel(page: Page) {
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 500 });
  }).toPass();
}

/** The audit entries an officer made about one member. */
export const auditFor = (memberId: string, by: string) =>
  query(
    "select summary from audit_log where record_id = $1 and actor_member_id = $2",
    [memberId, by],
  );

export const memberNow = async (id: string) =>
  (
    await query<{ email: string; phone: string | null }>(
      "select email, phone from members where id = $1",
      [id],
    )
  )[0]!;

export const statusNow = async (id: string, termId: string) =>
  (
    await query<{ account_type_id: string }>(
      "select account_type_id from member_account_types where member_id = $1 and term_id = $2",
      [id, termId],
    )
  )[0]?.account_type_id;
