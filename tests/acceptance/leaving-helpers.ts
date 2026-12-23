// The question HQ asks before someone leaves a form with something unsaved.
import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";
import { expectNoDialog } from "./discard-helpers";
import { click, isPhone, openMenu } from "./shell-helpers";

export const leaveQuestion = (page: Page) =>
  page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .filter({ hasText: "Leave without saving?" });

export async function expectLeaveQuestion(page: Page) {
  const question = leaveQuestion(page);
  await expect(question).toContainText("Your changes won't be saved.");
  await expect(
    question.getByRole("button", { name: "Keep editing", exact: true }),
  ).toBeVisible();
  await expect(
    question.getByRole("button", { name: "Leave", exact: true }),
  ).toBeVisible();
}

export async function keepEditing(page: Page) {
  await expectLeaveQuestion(page);
  await click(
    leaveQuestion(page).getByRole("button", {
      name: "Keep editing",
      exact: true,
    }),
  );
  await expect(leaveQuestion(page)).toHaveCount(0);
  // A phone's menu drawer may still be open over the form.
  if (isPhone(page)) await page.keyboard.press("Escape");
  await expectNoDialog(page);
}

export async function leave(page: Page) {
  await expectLeaveQuestion(page);
  await click(
    leaveQuestion(page).getByRole("button", { name: "Leave", exact: true }),
  );
  await expect(leaveQuestion(page)).toHaveCount(0);
}

/**
 * Follows a link to another page: the named one in the menu. A phone's page
 * below a top-level one has no menu button, so there it's the app bar's way
 * back. Returns the path the link goes to.
 */
export async function followLinkAway(page: Page, name = "Members") {
  const menuButton = page.getByRole("button", {
    name: "Open menu",
    exact: true,
  });
  let link: Locator;
  if (isPhone(page) && !(await menuButton.isVisible())) {
    link = page.getByRole("banner").getByRole("link").first();
  } else {
    const menu = await openMenu(page);
    link = menu
      .getByRole("link", { name, exact: true })
      .filter({ visible: true })
      .first();
  }
  const href = await link.getAttribute("href");
  await click(link);
  return new URL(href!, page.url()).pathname;
}

export const atPath = (page: Page, path: string) =>
  expect(page).toHaveURL((url) => url.pathname === path);

/**
 * Types into a field as a person does. The click matters: a browser lets a page
 * stop Back or a closing tab only once someone has clicked or typed on it.
 */
export async function typeInto(field: Locator, text: string) {
  await click(field);
  await field.fill(text);
}

export const textbox = (page: Page, name: string | RegExp) =>
  page.getByRole("textbox", { name, exact: true });
