import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  chooseOption,
  expectClearOfBar,
  expectRefusedKindClear,
  expectWrongAmountClear,
  expectWrongPriceClear,
  putJustAboveBar,
  requirement,
  saveButton,
  scrollToTheEnd,
} from "./form-errors-helpers";
import { grantOnly } from "./invitations-helpers";
import { makeMember, tag } from "./roster-helpers";
import { SEEDED, click, isPhone, needsDatabase } from "./shell-helpers";
import {
  makeFormTask,
  makeOfficer,
  newAudience,
  type Person,
} from "./task-forms-helpers";

// On a 390px phone, a wrong field and its error are clear of the form's bar of
// actions once saving has put focus there. Twice the text size is in
// large-text.spec.ts.

needsDatabase();

test.beforeEach(async ({ page }) => {
  test.skip(!isPhone(page), "Phone rules");
  await page.setViewportSize({ width: 390, height: 844 });
});

test("Confirm a wrong required amount just above the save bar is shown with its error clear of the bar", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await expectWrongAmountClear(page);
});

test("Confirm a change of counting refused from the end of a requirement shows the field and its error clear of the bar", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await expectRefusedKindClear(page);
});

test("Confirm a wrong price in a store item's last size is shown with its error clear of the bar", async ({
  context,
  page,
}) => {
  const manager = await makeMember({ lastName: `Shop${tag()}`, signIn: true });
  await grantOnly(manager.id, "manage-the-store");
  await signIn(context, manager.email);
  await expectWrongPriceClear(page);
});

test("Confirm a wrong Google Workspace domain just above the save bar is shown with its error clear of the bar", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/settings/chapter/general");
  const domain = page.getByLabel("Google Workspace domain", { exact: true });
  await domain.fill("not a domain");
  await putJustAboveBar(page, domain);
  await click(saveButton(page, "Save changes"));

  await expectClearOfBar(page, domain, page.locator("#workspace-domain-error"));
});

test("Confirm new passwords that don't match show the second one and its error clear of the bar in a short window", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/settings/account/password");
  await page.getByLabel("Current password").fill("what-it-is-now-1");
  await page
    .getByLabel("New password", { exact: true })
    .fill("a-much-longer-password-1");
  const confirm = page.getByLabel("Confirm new password", { exact: true });
  await confirm.fill("a-much-longer-password-2");
  // The page is short, so this makes the window short too.
  await putJustAboveBar(page, confirm);
  await click(saveButton(page, "Change password"));

  await expectClearOfBar(
    page,
    confirm,
    page.locator("#confirm-password-error"),
  );
});

/** A form with one question, and a new one added under it. */
async function addSecondQuestion(
  page: Page,
  signInAs: (email: string) => Promise<void>,
) {
  const officer = await makeOfficer();
  const { member } = await newAudience();
  const task = await makeFormTask({
    officer,
    members: [member as Person],
    questions: [{ kind: "short", label: "Full name" }],
  });
  await signInAs(officer.email);
  await page.goto(`/tasks/${task.id}/form`);
  await click(saveButton(page, "Add question"));
  const added = page.getByRole("region", { name: "Question 2", exact: true });
  await expect(added).toBeVisible();
  return added;
}

test("Confirm a form question with no title just above the save bar is shown with its error clear of the bar", async ({
  context,
  page,
}) => {
  const added = await addSecondQuestion(page, (email) =>
    signIn(context, email),
  );
  const title = added.getByRole("textbox", { name: "Question", exact: true });
  await putJustAboveBar(page, title);
  await click(saveButton(page, "Save form"));

  await expectClearOfBar(page, title, added.locator('[id$="-label-error"]'));
});

test("Confirm a choice question with no options puts focus on Add option, with its error clear of the bar", async ({
  context,
  page,
}) => {
  const added = await addSecondQuestion(page, (email) =>
    signIn(context, email),
  );
  await added
    .getByRole("textbox", { name: "Question", exact: true })
    .fill("Shirt size");
  await added
    .getByLabel("Type", { exact: true })
    .selectOption({ label: "Multiple choice" });
  await expect(added.getByLabel("Option 1", { exact: true })).toHaveCount(0);
  const add = added.getByRole("button", { name: "Add option" });
  await putJustAboveBar(page, add);
  await click(saveButton(page, "Save form"));

  await expectClearOfBar(page, add, added.locator('[id$="-options-error"]'));
});

/**
 * A new event's form. Making the requirement first gives the officer a
 * calendar they can add to, and something to give credit for.
 */
async function openNewEvent(page: Page) {
  const made = await requirement();
  await page.goto("/events/new");
  const title = page.getByLabel("Title", { exact: true });
  await expect(title).toBeVisible();
  const row = page.getByRole("group", {
    name: "Credit for attending",
    exact: true,
  });
  return {
    title,
    requirement: made.name,
    pick: row.getByLabel("Requirement").first(),
    credit: row.getByLabel("Credit", { exact: true }).first(),
    creditError: page.locator("#credit-attendCredit-0-error"),
  };
}

/** A screen reader says why along with the field. */
async function expectDescribedBy(field: Locator, error: Locator) {
  const words = (await error.innerText()).trim();
  expect(words, "the error says something").not.toBe("");
  await expect(field).toHaveAccessibleDescription(
    new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
}

test("Confirm a new event with no title and an empty credit row puts focus on the title, first on the page", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  const form = await openNewEvent(page);
  await scrollToTheEnd(page);
  await click(saveButton(page, "Create event"));

  await expect(form.creditError).toBeVisible();
  await expectClearOfBar(page, form.title, page.locator("#event-title-error"));
});

test("Confirm a wrong attendance limit just above the save bar is shown, with its error clear of the bar and read with it", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  const form = await openNewEvent(page);
  await form.title.fill(`Limit ${tag()}`);
  await chooseOption(form.pick, form.requirement);
  await form.credit.fill("1");
  const limit = page.getByLabel(/^Attendance limit/);
  await limit.fill("0");
  await putJustAboveBar(page, limit);
  await click(saveButton(page, "Create event"));

  const error = page.locator("#event-attendanceLimit-error");
  await expectClearOfBar(page, limit, error);
  await expectDescribedBy(limit, error);
});

test("Confirm an empty credit just above the save bar is shown, with its error clear of the bar and read with it", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  const form = await openNewEvent(page);
  await form.title.fill(`Credit ${tag()}`);
  await chooseOption(form.pick, form.requirement);
  await putJustAboveBar(page, form.credit);
  await click(saveButton(page, "Create event"));

  await expectClearOfBar(page, form.credit, form.creditError);
  await expectDescribedBy(form.credit, form.creditError);
});
