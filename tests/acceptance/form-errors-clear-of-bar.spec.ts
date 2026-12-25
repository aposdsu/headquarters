import type { BrowserContext, Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  grants,
  groups,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { pickAudience } from "./audience-picker-helpers";
import { makeNamedType, makeTreasurer } from "./dues-helpers";
import { makeAudienceEvent } from "./events-helpers";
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
import { THIS_TERM, makeAccountType, makeMember, tag } from "./roster-helpers";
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

test("Confirm adding a member with an email someone already has puts focus on Email, with why clear of the bar", async ({
  context,
  page,
}) => {
  const other = await makeMember({ lastName: `Taken${tag()}` });
  await signIn(context, SEEDED.admin);
  await page.goto("/members/new");
  await page.getByLabel("First name", { exact: true }).fill("Second");
  await page.getByLabel("Last name", { exact: true }).fill(`Copy${tag()}`);
  const email = page.getByLabel(/^Email/);
  await email.fill(other.email);
  await page.getByLabel("Status", { exact: true }).selectOption({ index: 1 });
  // The page is short, so this makes the window short too.
  await putJustAboveBar(page, email);
  await click(saveButton(page, "Add member"));

  const why = page.getByText("A member already has this email.");
  await expectClearOfBar(page, email, why);
});

/** An event's edit form, and the selects for who it's for. */
async function openAudience(page: Page) {
  const id = await makeAudienceEvent({ title: `Who ${tag()}` });
  await page.goto(`/events/${id}/edit`);
  const select = (label: string) =>
    page.getByLabel(label, { exact: true }).filter({ visible: true }).first();
  await expect(select("Who can see it")).toBeVisible();
  return {
    see: select("Who can see it"),
    signUp: select("Who can sign up"),
  };
}

/**
 * An event's edit form, not yet saved, with a sign-up choice that can't see the
 * event, and that choice's Remove button.
 */
async function chooseBlindSignUp(context: BrowserContext, page: Page) {
  const seers = await makeAccountType(`Seers ${tag()}`);
  const blind = await makeAccountType(`Blind ${tag()}`);
  await signIn(context, SEEDED.exec);
  const form = await openAudience(page);
  await chooseOption(form.signUp, "Only some people");
  await pickAudience(page, 0, blind.name);
  await chooseOption(form.see, "Only some people");
  await pickAudience(page, 0, seers.name);
  const remove = page.getByRole("button", {
    name: `Remove ${blind.name}`,
    exact: true,
  });
  return { blind, remove };
}

test("Confirm a sign-up choice that can't see the event puts focus on its Remove button, with why clear of the bar and read with it", async ({
  context,
  page,
}) => {
  const { blind, remove } = await chooseBlindSignUp(context, page);
  await putJustAboveBar(page, remove);
  await click(saveButton(page, "Save changes"));

  const why = page
    .getByText(`${blind.name} can't see this event.`)
    .filter({ visible: true })
    .last();
  await expectClearOfBar(page, remove, why);
  await expectDescribedBy(remove, why);
});

test("Confirm holding Enter on Save doesn't press the Remove button that takes focus, and a fresh press does", async ({
  context,
  page,
}) => {
  const { remove } = await chooseBlindSignUp(context, page);
  await saveButton(page, "Save changes").focus();
  await page.keyboard.down("Enter");
  await expect(remove).toBeFocused();
  // Down again while it's already down is the repeat a held key sends.
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(remove).toBeVisible();
  await expect(remove).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(remove).toHaveCount(0);
});

test("Confirm choosing a group deleted since the form opened puts focus on Who can see it, with why clear of the bar", async ({
  context,
  page,
}) => {
  const name = `Gone group ${tag()}`;
  const [group] = await getDb()
    .insert(groups)
    .values({ name })
    .returning({ id: groups.id });
  await signIn(context, SEEDED.exec);
  const form = await openAudience(page);
  await chooseOption(form.see, "Only some people");
  await pickAudience(page, 0, name);
  await getDb().$client.query(
    "update groups set deleted_at = now() where id = $1",
    [group!.id],
  );
  await scrollToTheEnd(page);
  await click(saveButton(page, "Save changes"));

  await expectClearOfBar(
    page,
    form.see,
    page.getByText("Something you chose here was deleted. Choose again."),
  );
});

const TIME_TYPO = "Enter a time like 2:30 PM.";

/** Types a time that can't be read, then leaves the field. */
async function typeBadTime(page: Page, label: string) {
  const time = page.getByRole("combobox", { name: label, exact: true });
  await time.fill("abc");
  await time.press("Tab");
  await expect(time).toHaveAttribute("aria-invalid", "true");
  return time;
}

test("Confirm saving with a sign-ups time that can't be read puts focus on it without opening its list over the message", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  const form = await openNewEvent(page);
  await form.title.fill(`Time ${tag()}`);
  await chooseOption(form.pick, form.requirement);
  await form.credit.fill("1");
  const time = await typeBadTime(page, "Sign-ups open time");
  await scrollToTheEnd(page);
  await click(saveButton(page, "Create event"));

  const why = page.getByText(TIME_TYPO).filter({ visible: true });
  await expect(why).toHaveCount(1);
  await expectClearOfBar(page, time, why);
  await expect(time).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("listbox")).toHaveCount(0);

  // It still opens when asked for.
  await click(time);
  await expect(time).toHaveAttribute("aria-expanded", "true");
  await time.press("Escape");
  await expect(time).toHaveAttribute("aria-expanded", "false");
  await time.press("ArrowDown");
  await expect(time).toHaveAttribute("aria-expanded", "true");
});

test("Confirm an event made all day after a start time that can't be read saves", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  const form = await openNewEvent(page);
  const name = `All day ${tag()}`;
  await form.title.fill(name);
  await chooseOption(form.pick, form.requirement);
  await form.credit.fill("1");
  await typeBadTime(page, "Start time");
  await page.getByRole("checkbox", { name: "All day" }).check();
  await click(saveButton(page, "Create event"));

  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  await expect(
    page.getByRole("heading", { name, level: 1 }).filter({ visible: true }),
  ).toBeVisible();
  await expect(page.getByText(TIME_TYPO).filter({ visible: true })).toHaveCount(
    0,
  );
});

test("Confirm granting a role someone already has puts focus on the Give it to box, with why clear of the bar", async ({
  context,
  page,
}) => {
  const db = getDb();
  const t = tag();
  // Give it to offers only people with an account.
  const person = await makeMember({ lastName: `Held${t}`, signIn: true });
  const [role] = await db
    .insert(roles)
    .values({ name: `Held role ${t}` })
    .returning({ id: roles.id });
  try {
    await db
      .insert(rolePermissions)
      .values({ roleId: role!.id, permission: "edit-all-calendars" });
    await db
      .insert(grants)
      .values({ roleId: role!.id, termId: THIS_TERM, memberId: person.id });
    await signIn(context, SEEDED.admin);
    await page.goto("/permissions/grants/new");
    await page
      .getByLabel("Role", { exact: true })
      .selectOption({ label: `Held role ${t}` });
    const holder = page.getByRole("combobox", { name: /Give it to/ });
    await click(holder);
    // A phone searches in a sheet, which closes itself once someone's chosen.
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("combobox").fill(person.lastName);
    await click(
      sheet.getByRole("option", { name: new RegExp(person.lastName) }).first(),
    );
    await expect(sheet).toHaveCount(0);
    await expect(holder).toContainText(person.lastName);
    // Closing the sheet leaves focus on the box, so it has to start elsewhere.
    await page.getByLabel("Term", { exact: true }).focus();
    await scrollToTheEnd(page);
    await click(saveButton(page, "Grant role"));

    await expectClearOfBar(
      page,
      holder,
      page.getByText(/is already granted to/),
    );
  } finally {
    await db.delete(roles).where(eq(roles.id, role!.id));
  }
});

test("Confirm a calendar for an account type deleted since the form opened says why under the account types", async ({
  context,
  page,
}) => {
  const type = await makeAccountType(`Gone type ${tag()}`);
  await signIn(context, SEEDED.admin);
  await page.goto("/settings/chapter/calendars/new");
  await page.getByLabel("Name", { exact: true }).fill(`Cal ${tag()}`);
  await chooseOption(
    page.getByLabel("Who can see it", { exact: true }),
    "Some account types",
  );
  const mine = page.getByRole("checkbox", { name: new RegExp(type.name) });
  await click(mine);
  // Actives start ticked: only the type about to go is left.
  await click(page.getByRole("checkbox", { name: /^Actives\b/ }));
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(1);
  await getDb().$client.query(
    "update account_types set deleted_at = now() where id = $1",
    [type.id],
  );
  await click(saveButton(page, "Create calendar"));

  const why = page.getByText("Choose at least one account type.");
  await expect(why).toBeVisible();
  // A save brings back the types as they are now, so the deleted one leaves the
  // list and nothing is left ticked.
  await expect(mine).toHaveCount(0);
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);
  // The account types are the form's last checkboxes.
  const last = page.getByRole("checkbox").last();
  await expect(async () => {
    expect((await why.boundingBox())!.y).toBeGreaterThan(
      (await last.boundingBox())!.y,
    );
  }).toPass({ timeout: 5000 });
});

// Filling a field, or closing what it opened, leaves focus on it. A save is
// checked from nowhere, so that focus ending on the field means it was moved.
const letGoOfFocus = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

// ---- Dues -----------------------------------------------------------------------

/**
 * This term's dues form, with a type of its own among the amounts. Every save
 * here is refused by the form itself, so the term's dues stay as they are.
 */
async function openDues(context: BrowserContext, page: Page) {
  const treasurer = await makeTreasurer(`Dues${tag()}`);
  const name = `Bar dues ${tag()}`;
  const type = await makeNamedType(name, `${name}s`);
  await signIn(context, treasurer.email);
  await page.goto("/money/dues/fall-2026");
  const amount = page.locator(`#dues-${type.id}`);
  await expect(amount).toBeVisible();
  return {
    due: page.getByLabel("Due date", { exact: true }),
    amount,
    amountError: page.locator(`#dues-${type.id}-error`),
  };
}

test("Confirm a wrong dues amount just above the save bar takes focus, with its error under the type's name clear of the bar", async ({
  context,
  page,
}) => {
  const form = await openDues(context, page);
  await form.due.fill("2099-03-19");
  await form.amount.fill("abc");
  await letGoOfFocus(page);
  await putJustAboveBar(page, form.amount);
  await click(saveButton(page, "Save dues"));

  await expectClearOfBar(page, form.amount, form.amountError);
  await expectDescribedBy(form.amount, form.amountError);
});

test("Confirm dues with no due date, saved from the bottom, put focus on Due date", async ({
  context,
  page,
}) => {
  const form = await openDues(context, page);
  await form.due.fill("");
  await letGoOfFocus(page);
  await scrollToTheEnd(page);
  await click(saveButton(page, "Save dues"));

  await expectClearOfBar(page, form.due, page.locator("#dues-due-error"));
});

// ---- A new task -----------------------------------------------------------------

async function openNewTask(context: BrowserContext, page: Page) {
  const officer = await makeOfficer();
  await signIn(context, officer.email);
  await page.goto("/tasks/new");
  const title = page.getByLabel("Title", { exact: true });
  await expect(title).toBeVisible();
  return title;
}

test("Confirm a new task for nobody, saved from the bottom, puts focus on the search under Who it's for, with why clear of the bar", async ({
  context,
  page,
}) => {
  const title = await openNewTask(context, page);
  await title.fill(`Nobody ${tag()}`);
  await page.getByLabel("Due date", { exact: true }).fill("2099-03-19");
  await letGoOfFocus(page);
  await scrollToTheEnd(page);
  await click(saveButton(page, "Create task"));

  const search = page.getByRole("combobox", {
    name: "Search account types, groups, positions and members",
  });
  const why = page.locator("#audience-error");
  await expectClearOfBar(page, search, why);
  await expect(why).toContainText("Choose who it's for.");
  await expectDescribedBy(search, why);
  // Focus alone doesn't open the phone's sheet.
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Confirm a new task with nothing filled in, saved from the bottom, puts focus on Title", async ({
  context,
  page,
}) => {
  const title = await openNewTask(context, page);
  await scrollToTheEnd(page);
  await click(saveButton(page, "Create task"));

  await expectClearOfBar(page, title, page.locator("#title-error"));
});

// ---- Repeat ---------------------------------------------------------------------

/** A new event that only its repeat can be wrong about, repeating every week. */
async function openWeeklyEvent(context: BrowserContext, page: Page) {
  await signIn(context, SEEDED.exec);
  const form = await openNewEvent(page);
  await form.title.fill(`Series ${tag()}`);
  await chooseOption(form.pick, form.requirement);
  await form.credit.fill("1");
  await chooseOption(
    page.getByLabel("Repeat", { exact: true }),
    "Every week on",
  );
  return {
    count: page.getByLabel("Number of events"),
    endsOn: page.getByRole("button", { name: /^Ends on date/ }),
    why: page.locator("#event-repeat-error"),
  };
}

/** Saves with the wrong field just above the bar, and checks where it lands. */
async function saveWrongRepeat(
  page: Page,
  field: Locator,
  why: Locator,
  words: string,
) {
  await letGoOfFocus(page);
  await putJustAboveBar(page, field);
  await click(saveButton(page, "Create event"));

  await expectClearOfBar(page, field, why);
  await expect(why).toContainText(words);
  await expectDescribedBy(field, why);
}

test("Confirm a series ending after no number of events puts focus on Number of events, with why clear of the bar", async ({
  context,
  page,
}) => {
  const repeat = await openWeeklyEvent(context, page);
  await repeat.count.fill("");
  await expect(page.getByRole("radio", { name: "After" })).toBeChecked();
  await saveWrongRepeat(
    page,
    repeat.count,
    repeat.why,
    "A series needs at least 2 events.",
  );
});

test("Confirm a series ending on no date puts focus on Ends on, with why clear of the bar", async ({
  context,
  page,
}) => {
  const repeat = await openWeeklyEvent(context, page);
  await click(repeat.endsOn);
  // Choosing the chosen day again takes it away.
  await click(page.getByRole("dialog").getByRole("button", { pressed: true }));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await saveWrongRepeat(
    page,
    repeat.endsOn,
    repeat.why,
    "Choose an end date after the event's date.",
  );
});

test("Confirm a series ending before the event puts focus on Ends on, with why clear of the bar", async ({
  context,
  page,
}) => {
  const repeat = await openWeeklyEvent(context, page);
  await click(repeat.endsOn);
  const calendar = page.getByRole("dialog");
  // The default end is months ahead at most, so a year back is before the event.
  for (let i = 0; i < 12; i++) {
    await click(calendar.getByRole("button", { name: "Previous month" }));
  }
  await click(calendar.getByRole("button", { name: / 15$/ }).first());
  await expect(calendar).toHaveCount(0);
  await saveWrongRepeat(
    page,
    repeat.endsOn,
    repeat.why,
    "Choose an end date after the event's date.",
  );
});
