// Helpers for the system admin name specs. Not a test file.
//
// Assumptions the build must meet:
// - A system admin with no name yet (the helper that makes one in
//   system-page-helpers.ts stores only an email, as admins from before names
//   were) is asked "What's your name?" the first time a system page opens,
//   with "First name" and "Last name" and a "Continue" button.
// - The account button in the menu (the avatar on phones) has the person's name
//   in its accessible name, and opens a menu that holds their email, the words
//   "System admin", a "Your account" item and a "Sign out" item.
import type { Page } from "@playwright/test";
import { expect } from "../support/test";
import { click } from "./shell-helpers";
import { tag } from "./roster-helpers";

export const ASK = "What's your name?";

/** A last name made of letters only, so the name is its own on every screen. */
export function madeUpLastName() {
  return `Ellis${tag().replace(/\d/g, (d) => "abcdefghij"[Number(d)])}`;
}

export async function answerName(page: Page, first: string, last: string) {
  await page.getByLabel("First name").fill(first);
  await page.getByLabel("Last name").fill(last);
  await click(page.getByRole("button", { name: "Continue" }));
  await expect(
    page.getByRole("heading", { level: 1, name: "System", exact: true }),
  ).toBeVisible();
}

/** Opens /system, gives the name asked for, and lands on the System page. */
export async function giveName(page: Page, first: string, last: string) {
  await page.goto("/system");
  await expect(page.getByRole("heading", { name: ASK })).toBeVisible();
  await answerName(page, first, last);
}

/** The account button: the sidebar's on desktop, the avatar on phones. */
export const accountButton = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(name) }).first();

export const initialsOf = (first: string, last: string) =>
  `${first[0]}${last[0]}`;
