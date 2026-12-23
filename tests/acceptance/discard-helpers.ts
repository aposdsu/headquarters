// A dialog or sheet with something unsaved in it asks before Escape, the x or
// the backdrop closes it. The question takes the form's place in the same
// dialog, so while it's asked the dialog is found by the question's name.
import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";
import { click, openMenu } from "./shell-helpers";

export const discardQuestion = (page: Page) =>
  page
    .getByRole("dialog", { name: "Discard changes?" })
    .or(page.getByRole("alertdialog", { name: "Discard changes?" }));

export async function answerDiscard(
  page: Page,
  answer: "Keep editing" | "Discard",
) {
  const question = discardQuestion(page);
  await expect(question).toContainText(
    /Your changes to this won['’]t be saved\./,
  );
  // The two answers carry the question, so a screen reader reads it out with
  // the button that has focus.
  const answers = question.getByRole("group", { name: "Discard changes?" });
  await expect(answers).toHaveAccessibleName("Discard changes?");
  await expect(answers).toHaveAccessibleDescription(
    /^Your changes to this won['\u2019]t be saved\.$/,
  );
  await click(answers.getByRole("button", { name: answer }));
  await expect(question).toBeHidden();
}

/** Closed outright: a question would still be a dialog on the page. */
export const expectNoDialog = (page: Page) =>
  expect(
    page.getByRole("dialog").or(page.getByRole("alertdialog")),
  ).toHaveCount(0);

// Not page.goBack(), which waits for a navigation that may never come.
export const back = (page: Page) => page.evaluate(() => history.back());

/** Presses the button and goes Back at once, while its dialog is still fading. */
export const clickThenBack = (button: Locator) =>
  button.evaluate((el: HTMLElement) => {
    el.click();
    history.back();
  });

/** Reaches a Money tab by links, so Back has somewhere to go within the app. */
export async function openMoneyByLinks(
  page: Page,
  tab: "Dues and fees" | "Ledger",
) {
  await page.goto("/");
  const menu = await openMenu(page);
  await click(
    menu
      .getByRole("link", { name: "Money", exact: true })
      .filter({ visible: true })
      .first(),
  );
  await expect(page).toHaveURL(/\/money$/);
  await click(page.getByRole("tab", { name: tab }));
  await expect(page).toHaveURL(/\/money\?tab=/);
  // The page left stays in the document, hidden: wait until it is, and name
  // fields on the new one exactly.
  await expect(
    page.getByRole("button", { name: /^Customize( home)?$/ }),
  ).toHaveCount(0);
}
