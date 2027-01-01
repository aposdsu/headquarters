// Finding members on Money's Balances list, which is a table from tablets up and
// a list of rows on phones.
import type { Page } from "@playwright/test";
import { isPhone } from "./shell-helpers";

/** The box of members, named whether or not it has a heading. */
export const balancesBox = (page: Page) =>
  page.getByRole("main").getByRole("region", { name: "Balances", exact: true });

/** The link that opens a member's account: on phones it is their whole row. */
export const balanceLink = (page: Page, text: string) =>
  balancesBox(page).getByRole("link").filter({ hasText: text });

/** A member's row: a table row from tablets up, a link on phones. */
export const balanceRow = (page: Page, text: string) =>
  isPhone(page)
    ? balanceLink(page, text)
    : balancesBox(page).getByRole("row").filter({ hasText: text });
