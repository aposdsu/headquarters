import type { Browser, BrowserContext, Page } from "@playwright/test";
import { readMoney } from "../../lib/money.ts";
import { createStoreItem } from "../../server/actions/store.ts";
import { deleteTask } from "../../server/actions/tasks.ts";
import { getDb } from "../../server/db/index.ts";
import { grants, rolePermissions, roles } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { deleteAccountByOfficer } from "./delete-account-helpers";
import { chooseKind, requirementWithCredit } from "./form-errors-helpers";
import {
  CHANGED,
  expectNoFailedSave,
  NO_PERMISSION,
  changedFlash,
  expectChangedNotice,
  expectFocusInside,
  expectNoticeInside,
  expectWhyAtTop,
  flash,
  loadLatest,
  pressRenewing,
  takeTheLatest,
  whileRenewing,
} from "./keep-unsaved-work-helpers";
import { cleanUpFields, makeField } from "./profile-fields-helpers";
import {
  choosePhoto as pickProfilePhoto,
  cropDialog,
  makePhoto,
} from "./profile-photo-helpers";
import {
  makeChanger,
  makeWithPassword,
  newAddress,
} from "./sign-in-email-change-helpers";
import {
  THIS_TERM,
  makeOfficer as makeRosterOfficer,
  makeAccountType,
  makeMember,
  tag,
} from "./roster-helpers";
import { SEEDED, click, isPhone, needsDatabase } from "./shell-helpers";
import {
  ENDED_ON_SERVER,
  expectSignedOut,
  makeMember as makeSignedOutMember,
  startSession,
  useOwnClientAddress,
} from "./signed-out-helpers";
import {
  byId,
  makeFormTask,
  makeOfficer,
  newAudience,
  sendAnswers,
  type Person,
} from "./task-forms-helpers";
import { solidPng } from "./test-files";

// What someone typed stays when their save is refused, even when the reply
// brings back a newer page: on a requirement, a task's form, a store item and
// Edit profile.
// Each test makes its own records and nothing seeded is changed.

needsDatabase();

const gone = (thing: string) => `This ${thing} was removed.`;

const sql = async <T = { id: string }>(text: string, values: unknown[] = []) =>
  (await getDb().$client.query(text, values)).rows as T[];

const field = (page: Page, label: string) =>
  page.getByLabel(label, { exact: true });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

/**
 * The not-found page in place of a deleted record's. It can arrive with a 200,
 * after the page has started, so this goes by what's shown.
 */
async function expectNotFound(page: Page, names: string[]) {
  await expect(
    page.getByRole("heading", { name: "This is no longer available" }),
  ).toBeVisible();
  for (const name of names) {
    await expect(page.getByText(name)).toHaveCount(0);
  }
}

// ---- A requirement ------------------------------------------------------------

const KIND_REFUSED = /how it's counted can't change/i;

/** What "Counting method" reads. */
async function expectKind(page: Page, label: string) {
  const kind = field(page, "Counting method");
  const native = (await kind.evaluate((el) => el.tagName)) === "SELECT";
  await expect(native ? kind.locator("option:checked") : kind).toHaveText(
    label,
  );
}

/** A part typed in, and a change of counting that the server refuses. */
async function typeRefusedRequirement(page: Page) {
  await click(button(page, "Add a part"));
  await field(page, "Part 1").fill("Campus");
  await chooseKind(page, "A count");
}

async function saveRefusedRequirement(page: Page) {
  await pressRenewing(page, button(page, "Save changes"));
  // It may first ask who the change affects.
  const ask = page.getByRole("dialog", { name: /Save new required amounts/ });
  if (await ask.isVisible()) {
    await pressRenewing(page, ask.getByRole("button", { name: /^Save/ }));
  }
}

async function expectRequirementKept(page: Page) {
  await expect(page.getByText(KIND_REFUSED)).toBeVisible();
  await expect(field(page, "Part 1")).toHaveValue("Campus");
  await expectKind(page, "A count");
}

test("Confirm a requirement changed by someone else keeps what was typed when its save is refused, and Load the latest shows theirs", async ({
  context,
  page,
}) => {
  const r = await requirementWithCredit();
  await signIn(context, SEEDED.exec);
  await page.goto(`${r.path}/edit`);
  const theirs = `Renamed ${tag()}`;
  await sql("update requirements set name = $2 where id = $1", [r.id, theirs]);
  await typeRefusedRequirement(page);
  await saveRefusedRequirement(page);

  await expectRequirementKept(page);
  await expect(field(page, "Name")).toHaveValue(r.name);
  await expectChangedNotice(page);

  await takeTheLatest(page);
  await expect(field(page, "Name")).toHaveValue(theirs);
  await expect(field(page, "Part 1")).toHaveCount(0);
  await expectKind(page, "Hours and minutes");
});

test("Confirm the question about who a requirement's change affects also says someone else changed it", async ({
  context,
  page,
}) => {
  const r = await requirementWithCredit();
  await signIn(context, SEEDED.exec);
  await page.goto(`${r.path}/edit`);
  await sql("update requirements set name = $2 where id = $1", [
    r.id,
    `Renamed ${tag()}`,
  ]);
  await field(page, "Cap on outside credit (Optional)").fill("30m");
  await pressRenewing(page, button(page, "Save changes"));

  const ask = page.getByRole("dialog", { name: "Save the new cap?" });
  await expect(ask).toBeVisible();
  await expectNoticeInside(ask);
  await expectFocusInside(ask);
  await click(ask.getByRole("button", { name: "Cancel" }));
  await expect(field(page, "Cap on outside credit (Optional)")).toHaveValue(
    "30m",
  );
  await expect(field(page, "Name")).toHaveValue(r.name);
  await expectChangedNotice(page);
});

test("Confirm a refused save of a requirement nobody else changed keeps what was typed with no notice, and it saves once corrected", async ({
  context,
  page,
}) => {
  const r = await requirementWithCredit();
  await signIn(context, SEEDED.exec);
  await page.goto(`${r.path}/edit`);
  await typeRefusedRequirement(page);
  await saveRefusedRequirement(page);

  await expectRequirementKept(page);
  await expect(changedFlash(page)).toHaveCount(0);

  await chooseKind(page, "Hours and minutes");
  await click(button(page, "Save changes"));
  await expect(page).toHaveURL(new RegExp(`${r.path}$`));
  await page.goto(`${r.path}/edit`);
  await expect(field(page, "Part 1")).toHaveValue("Campus");
});

test("Confirm a requirement deleted by someone else keeps what was typed to copy, says it's gone, and its address is then not found", async ({
  context,
  page,
}) => {
  const r = await requirementWithCredit();
  await signIn(context, SEEDED.exec);
  await page.goto(`${r.path}/edit`);
  const typed = `Typed ${tag()}`;
  await field(page, "Name").fill(typed);
  await sql("delete from requirements where id = $1", [r.id]);
  await pressRenewing(page, button(page, "Save changes"));

  await expect(flash(page, gone("requirement"))).toBeFocused();
  await expect(field(page, "Name")).toHaveValue(typed);
  await expect(loadLatest(page)).toHaveCount(0);

  await page.goto(`${r.path}/edit`);
  await expectNotFound(page, [r.name, typed]);
  await expect(field(page, "Name")).toHaveCount(0);
  await expect(button(page, "Save changes")).toHaveCount(0);
});

/** Enough on the form that its top is far above its end, on a phone. */
async function fillToTheEnd(page: Page) {
  const had = await page.getByLabel(/^Part \d+$/).count();
  for (const [i, name] of ["Alpha", "Bravo", "Delta", "Echo"].entries()) {
    await click(button(page, "Add a part"));
    await field(page, `Part ${had + i + 1}`).fill(name);
  }
  await button(page, "Delete requirement…").scrollIntoViewIfNeeded();
  await expect(field(page, "Name")).not.toBeInViewport();
}

test("Confirm on a phone, a save from the bottom of a long form for a deleted requirement brings the notice into view with focus", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), "Only a phone's screen is this far from the top.");
  const r = await requirementWithCredit();
  await signIn(context, SEEDED.exec);
  await page.goto(`${r.path}/edit`);
  await click(button(page, "Add a part"));
  await field(page, "Part 1").fill("Campus");
  await fillToTheEnd(page);
  await sql("delete from requirements where id = $1", [r.id]);
  await pressRenewing(page, button(page, "Save changes"));

  const notice = flash(page, gone("requirement"));
  await expect(notice).toBeFocused();
  await expect(notice).toBeInViewport();
});

/** A save from the bottom of a long form, refused at a field near its top. */
async function refuseKindFromTheEnd(page: Page) {
  await typeRefusedRequirement(page);
  await fillToTheEnd(page);
  await saveRefusedRequirement(page);

  const kind = field(page, "Counting method");
  await expect(kind).toBeFocused();
  await expect(kind).toBeInViewport();
}

test("Confirm on a phone, a refused save from the bottom of a long form that someone else changed puts focus on the refused field, not the notice", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), "Only a phone's screen is this far from the top.");
  const r = await requirementWithCredit();
  await signIn(context, SEEDED.exec);
  await page.goto(`${r.path}/edit`);
  await sql("update requirements set name = $2 where id = $1", [
    r.id,
    `Renamed ${tag()}`,
  ]);
  await refuseKindFromTheEnd(page);

  await expectChangedNotice(page);
  await expect(flash(page, CHANGED)).not.toBeFocused();
});

test("Confirm on a phone, a refused save from the bottom of a long form nobody else changed puts focus on the refused field with no notice", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), "Only a phone's screen is this far from the top.");
  const r = await requirementWithCredit();
  await signIn(context, SEEDED.exec);
  await page.goto(`${r.path}/edit`);
  await refuseKindFromTheEnd(page);

  await expect(changedFlash(page)).toHaveCount(0);
});

const NOT_A_TYPE = "Required amounts can only be set for account types.";

test("Confirm on a phone, a save from the bottom of a long form refused as a whole puts focus on the message at the top", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), "Only a phone's screen is this far from the top.");
  const r = await requirementWithCredit();
  const type = await makeAccountType(`Gone ${tag()}`);
  await signIn(context, SEEDED.exec);
  await page.goto(`${r.path}/edit`);
  await field(page, type.name).fill("2h");
  await fillToTheEnd(page);
  await sql("update account_types set deleted_at = now() where id = $1", [
    type.id,
  ]);
  await pressRenewing(page, button(page, "Save changes"));

  const why = flash(page, NOT_A_TYPE);
  await expect(why).toBeFocused();
  await expect(why).toBeInViewport();
  await expect(changedFlash(page)).toHaveCount(0);
  await expect(field(page, type.name)).toHaveValue("2h");
});

test("Confirm a question opened while someone else's change is showing has the focus, and Cancel gives it back to Save changes", async ({
  context,
  page,
}) => {
  const r = await requirementWithCredit();
  await signIn(context, SEEDED.exec);
  await page.goto(`${r.path}/edit`);
  await sql("update requirements set name = $2 where id = $1", [
    r.id,
    `Renamed ${tag()}`,
  ]);
  await typeRefusedRequirement(page);
  await saveRefusedRequirement(page);
  await expectChangedNotice(page);

  await chooseKind(page, "Hours and minutes");
  await field(page, "Cap on outside credit (Optional)").fill("30m");
  // By keyboard: not every browser focuses a button that's clicked.
  await button(page, "Save changes").press("Enter");

  const ask = page.getByRole("dialog", { name: "Save the new cap?" });
  await expect(ask).toBeVisible();
  await expectFocusInside(ask);
  await click(ask.getByRole("button", { name: "Cancel" }));
  await expect(ask).toHaveCount(0);
  await expect(button(page, "Save changes")).toBeFocused();
});

test("Confirm with someone else's change showing, a field with its own error keeps the focus it takes", async ({
  context,
  page,
}) => {
  const r = await requirementWithCredit();
  await signIn(context, SEEDED.exec);
  await page.goto(`${r.path}/edit`);
  await sql("update requirements set name = $2 where id = $1", [
    r.id,
    `Renamed ${tag()}`,
  ]);
  await typeRefusedRequirement(page);
  await saveRefusedRequirement(page);
  await expectChangedNotice(page);

  await field(page, "Name").fill("");
  await click(button(page, "Save changes"));
  await expect(page.getByText("Give the requirement a name.")).toBeVisible();
  await expect(field(page, "Name")).toBeFocused();
  await expect(changedFlash(page)).toBeVisible();
});

test("Confirm signing out elsewhere while a requirement is open still brings up You're signed out, with what was typed kept", async ({
  context,
  page,
}) => {
  await useOwnClientAddress(context);
  const officer = await makeSignedOutMember("set-requirements");
  const r = await requirementWithCredit();
  await startSession(context, officer);
  await page.goto(`${r.path}/edit`);
  const typed = `Typed ${tag()}`;
  await field(page, "Name").fill(typed);
  await ENDED_ON_SERVER.end(context, officer);
  await click(button(page, "Save changes"));

  const dialog = await expectSignedOut(page);
  await click(dialog.getByRole("button", { name: "Not now" }));
  await expect(field(page, "Name")).toHaveValue(typed);
});

// ---- A task's form -------------------------------------------------------------

/** A form that one member has answered, so removing a question asks first. */
async function answeredForm() {
  const officer = await makeOfficer();
  const { member } = await newAudience();
  const task = await makeFormTask({
    officer,
    members: [member as Person],
    questions: [
      { kind: "short", label: "Full name" },
      { kind: "short", label: "Notes" },
    ],
  });
  await sendAnswers(
    task.id,
    member,
    byId(task.questions, { "Full name": "Ann Lee", Notes: "None" }),
  );
  return { officer, task, path: `/tasks/${task.id}` };
}

const question = (page: Page, number: number) =>
  page.getByRole("region", { name: `Question ${number}`, exact: true });

const questionText = (page: Page, number: number) =>
  question(page, number).getByRole("textbox", {
    name: "Question",
    exact: true,
  });

/** Opens a question's box, where it shows closed. */
async function openQuestion(page: Page, number: number, label: string) {
  const row = page.getByRole("button", {
    name: new RegExp(`${number}\\. ${label}`),
  });
  await expect(questionText(page, number).or(row).first()).toBeVisible();
  if (!(await questionText(page, number).isVisible())) await click(row);
  await expect(questionText(page, number)).toHaveValue(label);
}

/** Renames the second question and removes the first, which has an answer. */
async function typeAskedForm(page: Page) {
  await openQuestion(page, 2, "Notes");
  await questionText(page, 2).fill("More notes");
  await openQuestion(page, 1, "Full name");
  await click(question(page, 1).getByRole("button", { name: "More" }));
  await click(page.getByRole("menuitem", { name: "Delete" }));
}

const askedToRemove = (page: Page) =>
  page.getByRole("dialog", { name: "Save this form?" });

/** The form as typed: one question, with its new words. */
async function expectFormKept(page: Page) {
  await openQuestion(page, 1, "More notes");
  await expect(question(page, 2)).toHaveCount(0);
}

test("Confirm a task's form changed by someone else keeps the edits and its question about answers, and Load the latest shows theirs", async ({
  context,
  page,
}) => {
  const { officer, task, path } = await answeredForm();
  await signIn(context, officer.email);
  await page.goto(`${path}/form`);
  await typeAskedForm(page);
  await sql(
    "update task_questions set label = 'Legal name' where task_id = $1 and label = 'Full name'",
    [task.id],
  );
  await pressRenewing(page, button(page, "Save form"));

  await expect(askedToRemove(page)).toBeVisible();
  await expectNoticeInside(askedToRemove(page));
  await expectFocusInside(askedToRemove(page));
  await click(askedToRemove(page).getByRole("button", { name: "Cancel" }));
  await expectFormKept(page);
  await expectChangedNotice(page);

  await takeTheLatest(page);
  await openQuestion(page, 1, "Legal name");
  await openQuestion(page, 2, "Notes");
});

test("Confirm a task's form nobody else changed keeps the edits through its question about answers with no notice, and saves once agreed", async ({
  context,
  page,
}) => {
  const { officer, path } = await answeredForm();
  await signIn(context, officer.email);
  await page.goto(`${path}/form`);
  await typeAskedForm(page);
  await pressRenewing(page, button(page, "Save form"));

  await expect(askedToRemove(page)).toBeVisible();
  await expect(changedFlash(page)).toHaveCount(0);
  await click(askedToRemove(page).getByRole("button", { name: "Cancel" }));
  await expectFormKept(page);

  await click(button(page, "Save form"));
  await click(
    askedToRemove(page).getByRole("button", {
      name: "Save and remove answers",
    }),
  );
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await page.goto(`${path}/form`);
  await expectFormKept(page);
});

test("Confirm a task deleted by someone else keeps its form's edits to copy, says it's gone, and its address is then not found", async ({
  context,
  page,
}) => {
  const { officer, task, path } = await answeredForm();
  await signIn(context, officer.email);
  await page.goto(`${path}/form`);
  await openQuestion(page, 2, "Notes");
  await questionText(page, 2).fill("More notes");
  const deleted = await deleteTask(
    getDb(),
    { memberId: officer.id },
    { id: task.id },
  );
  expect(deleted.ok, JSON.stringify(deleted)).toBe(true);
  await pressRenewing(page, button(page, "Save form"));

  await expect(flash(page, gone("task"))).toBeFocused();
  await expect(questionText(page, 2)).toHaveValue("More notes");
  await expect(loadLatest(page)).toHaveCount(0);

  await page.goto(`${path}/form`);
  await expectNotFound(page, [task.title, "More notes"]);
  await expect(question(page, 1)).toHaveCount(0);
  await expect(button(page, "Save form")).toHaveCount(0);
});

test("Confirm agreeing to remove answers on a task deleted meanwhile closes the question and puts focus on the notice", async ({
  context,
  page,
}) => {
  const { officer, task, path } = await answeredForm();
  await signIn(context, officer.email);
  await page.goto(`${path}/form`);
  await typeAskedForm(page);
  await click(button(page, "Save form"));
  await expect(askedToRemove(page)).toBeVisible();
  const deleted = await deleteTask(
    getDb(),
    { memberId: officer.id },
    { id: task.id },
  );
  expect(deleted.ok, JSON.stringify(deleted)).toBe(true);
  await pressRenewing(
    page,
    askedToRemove(page).getByRole("button", {
      name: "Save and remove answers",
    }),
  );

  await expect(askedToRemove(page)).toHaveCount(0);
  await expect(flash(page, gone("task"))).toBeFocused();
  await expectFormKept(page);
});

// ---- A store item --------------------------------------------------------------

const PHOTO_REFUSED = "The photo didn't upload. Choose it again.";
const description = (page: Page) => field(page, "Description (Optional)");

async function storeItem() {
  const manager = await makeMember({
    lastName: `Store${tag()}`,
    signIn: true,
  });
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Store ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "manage-the-store" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: manager.id });
  const name = `Kept scarf ${tag()}`;
  const made = await createStoreItem(
    db,
    { memberId: manager.id },
    { name, sizes: [{ size: "M", price: "35.00" }] },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  return { manager, id: made.data.id, name, path: `/store/${made.data.id}` };
}

const uploads = (memberId: string) =>
  sql(
    `select id from stored_files where uploaded_by = $1
        and kind = 'store-photo'`,
    [memberId],
  );

const choosePhoto = (page: Page) =>
  page.locator('input[type="file"][aria-label="Photo"]').setInputFiles({
    name: "scarf.png",
    mimeType: "image/png",
    buffer: solidPng(400, 400),
  });

/** Chooses a photo and waits for it to arrive. */
async function addPhoto(page: Page, memberId: string) {
  const before = (await uploads(memberId)).length;
  await choosePhoto(page);
  await expect
    .poll(async () => (await uploads(memberId)).length)
    .toBe(before + 1);
  await expect(button(page, "Change photo")).toBeVisible();
}

/** A description and a new photo whose upload HQ then no longer has. */
async function typeRefusedItem(page: Page, memberId: string) {
  await description(page).fill("Warm and striped.");
  await addPhoto(page, memberId);
  await sql(
    `update stored_files set deleted_at = now(), delete_reason = 'Removed'
      where uploaded_by = $1`,
    [memberId],
  );
}

async function expectItemKept(page: Page) {
  await expect(page.getByText(PHOTO_REFUSED)).toBeVisible();
  await expect(description(page)).toHaveValue("Warm and striped.");
}

test("Confirm a store item changed by someone else keeps what was typed when its save is refused, and Load the latest shows theirs", async ({
  context,
  page,
}) => {
  const item = await storeItem();
  await signIn(context, item.manager.email);
  await page.goto(`${item.path}/edit`);
  const theirs = `Renamed scarf ${tag()}`;
  await sql("update store_items set name = $2 where id = $1", [
    item.id,
    theirs,
  ]);
  await typeRefusedItem(page, item.manager.id);
  await pressRenewing(page, button(page, "Save changes"));

  await expectItemKept(page);
  await expect(field(page, "Name")).toHaveValue(item.name);
  await expectChangedNotice(page);

  await takeTheLatest(page);
  await expect(field(page, "Name")).toHaveValue(theirs);
  await expect(description(page)).toHaveValue("");
});

test("Confirm a refused save of a store item nobody else changed keeps what was typed with no notice, and it saves once corrected", async ({
  context,
  page,
}) => {
  const item = await storeItem();
  await signIn(context, item.manager.email);
  await page.goto(`${item.path}/edit`);
  await typeRefusedItem(page, item.manager.id);
  await pressRenewing(page, button(page, "Save changes"));

  await expectItemKept(page);
  await expect(changedFlash(page)).toHaveCount(0);

  await addPhoto(page, item.manager.id);
  await click(button(page, "Save changes"));
  await expect(page).toHaveURL(new RegExp(`${item.path}$`));
  await page.goto(`${item.path}/edit`);
  await expect(description(page)).toHaveValue("Warm and striped.");
});

test("Confirm saving a store item with a size or price missing puts focus on that row's field, with why", async ({
  context,
  page,
}) => {
  const item = await storeItem();
  await signIn(context, item.manager.email);
  await page.goto(`${item.path}/edit`);
  await click(button(page, "Add size"));
  const second = page
    .getByRole("listitem")
    .filter({ has: field(page, "Size") })
    .nth(1);
  const size = second.getByLabel("Size", { exact: true });
  const price = second.getByLabel("Price", { exact: true });
  const noPrice = readMoney("") as { error: string };

  await size.fill("L");
  await click(button(page, "Save changes"));
  await expect(second.getByText(noPrice.error)).toBeVisible();
  await expect(price).toBeFocused();

  await price.fill("40.00");
  await size.fill("");
  await click(button(page, "Save changes"));
  await expect(second.getByText("Enter a size.")).toBeVisible();
  await expect(size).toBeFocused();
});

test("Confirm choosing a photo keeps what was typed when someone else changed the item meanwhile, and says so", async ({
  context,
  page,
}) => {
  const item = await storeItem();
  await signIn(context, item.manager.email);
  await page.goto(`${item.path}/edit`);
  await description(page).fill("Warm and striped.");
  await sql("update store_items set name = $2 where id = $1", [
    item.id,
    `Renamed scarf ${tag()}`,
  ]);
  await whileRenewing(page, () => choosePhoto(page));

  await expect(button(page, "Change photo")).toBeVisible();
  await expect(description(page)).toHaveValue("Warm and striped.");
  await expect(field(page, "Name")).toHaveValue(item.name);
  await expectChangedNotice(page);
});

test("Confirm deleting a store item from its own page goes to the Store and stays, never saying it was removed", async ({
  context,
  page,
}) => {
  const item = await storeItem();
  await signIn(context, item.manager.email);
  await page.goto(`${item.path}/edit`);
  await click(button(page, "Delete item…"));
  // Watched from here, so a message that only flashes past counts too.
  await page.evaluate((words) => {
    new MutationObserver(() => {
      if (document.body.innerText.includes(words)) {
        document.documentElement.dataset.saidGone = "yes";
      }
    }).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  }, gone("item"));
  await pressRenewing(
    page,
    page.getByRole("dialog").getByRole("button", {
      name: "Delete item",
      exact: true,
    }),
  );

  await expect(page).toHaveURL(/\/store$/);
  await expect(
    page.getByRole("heading", { name: "Store", level: 1 }),
  ).toBeVisible();
  await expect(page.getByText(gone("item"))).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-said-gone");
});

test("Confirm someone whose permission was taken away keeps what was typed and is told why, and opening the page again refuses them", async ({
  context,
  page,
}) => {
  const item = await storeItem();
  await signIn(context, item.manager.email);
  await page.goto(`${item.path}/edit`);
  await description(page).fill("Warm and striped.");
  await sql("delete from grants where member_id = $1", [item.manager.id]);
  await pressRenewing(page, button(page, "Save changes"));

  await expect(flash(page, NO_PERMISSION)).toBeFocused();
  await expect(description(page)).toHaveValue("Warm and striped.");

  await page.goto(`${item.path}/edit`);
  await expect(page.getByText("You don't have access.")).toBeVisible();
  await expect(description(page)).toHaveCount(0);
});

test("Confirm New term keeps the typed name and dates and shows the not-allowed notice with focus when permission is taken away before saving, and creates no term", async ({
  context,
  page,
}) => {
  const officer = await makeMember({
    lastName: `Terms${tag()}`,
    signIn: true,
  });
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Terms ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values(
      ["change-chapter-settings", "change-term-dates"].map((permission) => ({
        roleId: role!.id,
        permission,
      })),
    );
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: officer.id });
  await signIn(context, officer.email);
  await page.goto("/settings/chapter/terms/new");

  const name = `Kept term ${tag()}`;
  await field(page, "Name").fill(name);
  await field(page, "First day").fill("3500-01-10");
  await field(page, "Last day").fill("3500-05-20");
  await sql("delete from grants where member_id = $1", [officer.id]);
  await pressRenewing(page, button(page, "Create term"));

  await expect(flash(page, NO_PERMISSION)).toBeFocused();
  await expect(field(page, "Name")).toHaveValue(name);
  await expect(field(page, "First day")).toHaveValue("3500-01-10");
  await expect(field(page, "Last day")).toHaveValue("3500-05-20");
  expect(await sql("select id from terms where name = $1", [name])).toEqual([]);
});

// ---- Edit profile ----------------------------------------------------------------

const preferredName = (page: Page) => page.getByLabel(/^Preferred first name/);

/** An officer on someone else's Edit profile. */
async function openSomeonesProfile(context: BrowserContext, page: Page) {
  const officer = await makeRosterOfficer(`Roster${tag()}`);
  const member = await makeMember({ lastName: `Edited${tag()}` });
  await signIn(context, officer.email);
  await page.goto(`/members/${member.id}/edit`);
  await expect(preferredName(page)).toBeVisible();
  return member;
}

test("Confirm Edit profile for a member whose account was deleted meanwhile keeps what was typed and says they're gone, with focus on why", async ({
  context,
  page,
}) => {
  const member = await openSomeonesProfile(context, page);
  const typed = `Typed ${tag()}`;
  await preferredName(page).fill(typed);
  await deleteAccountByOfficer(member.id);
  await pressRenewing(page, button(page, "Save changes"));

  await expectWhyAtTop(page, "This member was removed.", preferredName(page));
  await expect(preferredName(page)).toHaveValue(typed);
  expect(
    await sql("select id from members where preferred_first_name = $1", [
      typed,
    ]),
  ).toEqual([]);
});

test("Confirm Edit profile says which profile field was deleted meanwhile, under that field with focus in it, and keeps every answer", async ({
  context,
  page,
}) => {
  try {
    const staying = await makeField("Stays");
    const deleted = await makeField("Goes");
    const member = await openSomeonesProfile(context, page);
    const typed = `Typed ${tag()}`;
    await preferredName(page).fill(typed);
    await field(page, staying.name).fill("Kept answer");
    await field(page, deleted.name).fill("Answer with nowhere to go");
    await sql("delete from profile_fields where id = $1", [deleted.id]);
    await pressRenewing(page, button(page, "Save changes"));

    const missing = field(page, deleted.name);
    await expect(missing).toHaveAccessibleDescription(
      new RegExp(gone("field")),
    );
    await expect(page.getByText(gone("field"))).toBeVisible();
    await expect(missing).toBeFocused();
    await expectNoFailedSave(page);
    await expect(missing).toHaveValue("Answer with nowhere to go");
    await expect(field(page, staying.name)).toHaveValue("Kept answer");
    await expect(preferredName(page)).toHaveValue(typed);
    expect(
      await sql("select 1 from profile_answers where member_id = $1", [
        member.id,
      ]),
    ).toEqual([]);
    expect(
      await sql("select id from members where preferred_first_name = $1", [
        typed,
      ]),
    ).toEqual([]);
  } finally {
    await cleanUpFields();
  }
});

// ---- Saved apart from the form, after a refused save ------------------------------

const UNREADABLE =
  "Use 10 digits, like +1 (619) 555-0134. Outside the US, start with + and the country code.";
const phone = (page: Page) => page.getByLabel(/^Phone/);
const avatar = (page: Page) =>
  page.getByRole("main").locator("form span.rounded-full").first();

/** A new name and a phone number that can't be read, which is refused. */
async function refuseProfileSave(page: Page) {
  const typed = `Typed ${tag()}`;
  await preferredName(page).fill(typed);
  // Too few digits to be a number. The field formats what is typed, so what it
  // holds is read back rather than assumed.
  await phone(page).fill("61955");
  const held = await phone(page).inputValue();
  await pressRenewing(page, button(page, "Save changes"));
  await expect(page.getByText(UNREADABLE)).toBeVisible();
  return async () => {
    await expect(preferredName(page)).toHaveValue(typed);
    await expect(phone(page)).toHaveValue(held);
  };
}

async function savePickedPhoto(page: Page, browser: Browser, label: RegExp) {
  await pickProfilePhoto(page, label, await makePhoto(browser, 800, 600));
  await click(cropDialog(page).getByRole("button", { name: "Save photo" }));
  await expect(page.getByText("Photo saved.")).toBeVisible();
  await expect(cropDialog(page)).toBeHidden();
}

/** A member on their own Edit profile, with a photo and then a refused save. */
async function refusedWithPhoto(
  context: BrowserContext,
  page: Page,
  browser: Browser,
) {
  const lastName = `Photo${tag()}`;
  const me = await makeMember({ lastName, signIn: true });
  await signIn(context, me.email);
  await page.goto(`/members/${me.id}/edit`);
  await savePickedPhoto(page, browser, /^Add photo$/);
  // Opened again, so the first photo's toast is gone.
  await page.goto(`/members/${me.id}/edit`);
  const photo = avatar(page).locator("img");
  const before = (await photo.getAttribute("src"))!;
  const expectKept = await refuseProfileSave(page);
  return { me, photo, before, expectKept, initials: `P${lastName[0]}` };
}

test("Confirm a photo changed after a refused profile save shows the new photo, with what was typed kept", async ({
  context,
  page,
  browser,
}) => {
  const { me, photo, before, expectKept } = await refusedWithPhoto(
    context,
    page,
    browser,
  );
  try {
    await savePickedPhoto(page, browser, /^Change photo$/);

    await expect(photo).not.toHaveAttribute("src", before);
    await expectKept();
  } finally {
    // The member had no photo before, and other tests list every member.
    // Marked deleted the way their own "Remove photo" does it.
    await sql(
      `update stored_files
          set deleted_at = now(), deleted_by = $1, delete_reason = 'Photo removed'
        where kind = 'profile-photo' and belongs_to_id = $2 and deleted_at is null`,
      [me.id, me.id],
    );
  }
});

test("Confirm a photo removed after a refused profile save shows the initials and no Remove photo, with what was typed kept", async ({
  context,
  page,
  browser,
}) => {
  const { photo, expectKept, initials } = await refusedWithPhoto(
    context,
    page,
    browser,
  );
  await click(button(page, "Remove photo"));
  await click(
    page.getByRole("dialog").getByRole("button", { name: "Remove photo" }),
  );
  await expect(page.getByText("Photo removed.")).toBeVisible();

  await expect(photo).toHaveCount(0);
  await expect(avatar(page)).toHaveText(initials);
  await expect(button(page, "Remove photo")).toHaveCount(0);
  await expectKept();
});

test("Confirm a sign-in email link sent after a refused profile save shows as waiting when the dialog is opened again, with what was typed kept", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeChanger(t);
  const member = await makeWithPassword(`Waits${t}`);
  await signIn(context, officer.email);
  await page.goto(`/members/${member.id}/edit`);
  const expectKept = await refuseProfileSave(page);
  const address = newAddress();
  const dialog = page.getByRole("dialog");
  await click(button(page, "Change sign-in email"));
  await dialog.getByLabel("New email").fill(address);
  await click(dialog.getByRole("button", { name: "Send link" }));
  await expect(page.getByText(`Link sent to ${address}.`)).toBeVisible();
  await expect(dialog).toHaveCount(0);

  await click(button(page, "Change sign-in email"));
  await expect(
    dialog.getByText(`Waiting for Pat to confirm ${address}.`),
  ).toBeVisible();
  await click(dialog.getByRole("button", { name: "Cancel", exact: true }));
  await expectKept();
});
