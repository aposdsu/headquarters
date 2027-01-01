// Finding members on Money's Balances list, which is a table from tablets up and
// a list of rows on phones.
import type { Page } from "@playwright/test";
import { isPhone } from "./shell-helpers";

/** The box of members, named whether or not it has a heading. */
export const balancesBox = (page: Page) =>
  page.getByRole("main").getByRole("region", { name: "Balances", exact: true });

/** The link that opens a member's account, named by the member's name. */
export const balanceLink = (page: Page, text: string) =>
  balancesBox(page).getByRole("link").filter({ hasText: text });

/** The list's rows on phones: the list items holding a member's link, which
 * leaves out the list items naming what each member owes. */
export const balanceRows = (page: Page) =>
  balancesBox(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("link") });

/** A member's row: a table row from tablets up, a list item on phones. */
export const balanceRow = (page: Page, text: string) =>
  isPhone(page)
    ? balanceRows(page).filter({ hasText: text })
    : balancesBox(page).getByRole("row").filter({ hasText: text });
