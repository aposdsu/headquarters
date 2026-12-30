// Helpers for the officer table specs (the Members tab of Membership). Every
// test makes its own officer, account type and members, with names no other
// test uses, and narrows the table to them with the search field, so parallel
// tests never share anything and nothing seeded is changed.
//
// Assumed markup (everything is found by role and visible text):
// - the table is a grid named "Members": columnheaders, the name as the row's
//   rowheader and every other cell a gridcell; a member's row holds a link
//   named by their full name;
// - a cell's accessible name is its whole value ("Empty" when there's none),
//   its note is its accessible description, and while editing a cell that
//   can't change has aria-readonly="true";
// - a cell people type in opens a textbox named "<Column> for <name>"; one
//   with one choice opens a listbox of that name; positions, a birthday, bigs
//   and littles open a dialog of that name, whose rows are options with
//   aria-selected;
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

export const grid = (page: Page) =>
  main(page).getByRole("grid", { name: "Members" });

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

/** An account type at a given place in Account types' order. */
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
  await expect(grid(page)).toBeVisible();
  if (!search) return;
  await searchField(page).fill(search);
  // The unmatched rows are gone once the narrowed list says how many it has.
  await expect(
    main(page)
      .getByRole("heading", { name: /^\d+ members?$/ })
      .or(page.getByText("No members found."))
      .first(),
  ).toBeVisible();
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
  return r.getByRole("gridcell").or(r.getByRole("rowheader")).nth(at);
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

/** A string as a regular expression that matches it and nothing else. */
export const exactly = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** An option by its text, whether or not it's marked as the saved one. */
export const option = (list: Locator, name: string) =>
  list.getByRole("option", {
    name: new RegExp(`^${exactly(name)}( Previous)?$`),
  });

/** The field that opens in a cell people type in. */
export const textField = (page: Page, name: string, column: string) =>
  page.getByRole("textbox", { name: `${column} for ${name}`, exact: true });

/** The dialog a cell with several choices, or a birthday, opens. */
export const cellDialog = (page: Page, name: string, column: string) =>
  page.getByRole("dialog", { name: `${column} for ${name}`, exact: true });

/** Selects a text cell and opens it, leaving the field to type in. */
export async function openText(page: Page, name: string, column: string) {
  const at = await cell(page, name, column);
  await click(at);
  await page.keyboard.press("F2");
  const field = textField(page, name, column);
  await expect(field).toBeFocused();
  return field;
}

/** Types a value into a text cell and keeps it. */
export async function typeIn(
  page: Page,
  name: string,
  column: string,
  value: string,
) {
  const field = await openText(page, name, column);
  await field.fill(value);
  await field.press("Enter");
  await expect(field).toHaveCount(0);
}

/** Opens a cell with one choice and answers its list. */
export async function openChoice(page: Page, name: string, column: string) {
  await click(await cell(page, name, column));
  const list = page.getByRole("listbox", {
    name: `${column} for ${name}`,
    exact: true,
  });
  await expect(list).toBeVisible();
  return list;
}

export async function chooseInCell(
  page: Page,
  name: string,
  column: string,
  value: string,
) {
  const list = await openChoice(page, name, column);
  await click(option(list, value));
  await expect(list).toHaveCount(0);
}

/** Ticks or unticks options in a cell with several choices, then Done. */
export async function tickIn(
  page: Page,
  name: string,
  column: string,
  values: string[],
) {
  await click(await cell(page, name, column));
  const dialog = cellDialog(page, name, column);
  for (const value of values) {
    await click(dialog.getByRole("option", { name: value }));
  }
  await click(dialog.getByRole("button", { name: "Done" }));
  await expect(dialog).toHaveCount(0);
}

export const header = (page: Page, column: string) =>
  grid(page).getByRole("columnheader", { name: column, exact: true });

export const widthOf = async (at: Locator) => (await at.boundingBox())!.width;

/**
 * Where a header or cell is once the columns are shared out for the table's box
 * as it is now. Fewer rows can take the page's scrollbar away, and the columns
 * are then shared again: until they are, the box has room left after the last
 * column, or the table is wider than it by about a scrollbar.
 */
export async function settledBox(at: Locator) {
  await expect
    .poll(
      () =>
        at.evaluate((el) => {
          const table = el.closest('[role="grid"]')!;
          const box = table.parentElement!;
          // What's left after the last column, past rounding.
          const spare = table
            .querySelector("thead th[aria-hidden]")!
            .getBoundingClientRect().width;
          const over = box.scrollWidth - box.clientWidth;
          // Far over is more columns than fit, which are never shared out.
          return spare < 5 && (over <= 0 || over > 32);
        }),
      { message: "the columns to be shared out for the table's box" },
    )
    .toBe(true);
  return (await at.boundingBox())!;
}

/**
 * Escape for a menu that using a column's edge may have left open. The mouse can
 * leave the keyboard in the search field, where Escape would empty the search.
 */
export async function escapeOutsideSearch(page: Page) {
  await searchField(page).blur();
  await page.keyboard.press("Escape");
}

/** Where a column's right edge is, where it's taken hold of. */
export async function edgeOf(page: Page, column: string) {
  const box = (await header(page, column).boundingBox())!;
  return { x: box.x + box.width - 2, y: box.y + box.height / 2 };
}

/** Drags a column's edge this many pixels, to the right when positive. */
export async function dragEdge(page: Page, column: string, by: number) {
  const { x, y } = await edgeOf(page, column);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + by, y, { steps: 8 });
  await page.mouse.up();
}

/** Resolves once the next thing the page sends to be saved is answered. */
export const nextSave = (page: Page) =>
  page.waitForResponse((r) => r.request().method() === "POST");

/**
 * Whether this text can be read whole somewhere on screen: in an element that
 * neither cuts it off nor sits partly outside a box that hides what overflows.
 */
export const shownWhole = (page: Page, text: string) =>
  page.evaluate((wanted) => {
    const all = [...document.querySelectorAll<HTMLElement>("body *")];
    return all.some((el) => {
      if (el.textContent?.trim() !== wanted) return false;
      // Only the innermost element with this text says how it's drawn.
      if ([...el.children].some((c) => c.textContent?.trim() === wanted)) {
        return false;
      }
      const box = el.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) return false;
      if (getComputedStyle(el).visibility === "hidden") return false;
      for (let at: HTMLElement | null = el; at; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (style.overflowX === "visible") continue;
        if (at.scrollWidth > at.clientWidth + 1 && at === el) return false;
        const around = at.getBoundingClientRect();
        if (box.right > around.right + 1 || box.left < around.left - 1) {
          return false;
        }
      }
      return true;
    });
  }, text);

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
