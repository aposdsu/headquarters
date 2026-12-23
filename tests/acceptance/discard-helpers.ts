// A dialog or sheet with something unsaved in it asks before Escape, the x or
// the backdrop closes it. The question takes the form's place in the same
// dialog, so while it's asked the dialog is found by the question's name.
import type { Page } from "@playwright/test";
import { expect } from "../support/test";
import { click } from "./shell-helpers";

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
