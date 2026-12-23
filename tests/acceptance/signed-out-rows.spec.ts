import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { and, asc, eq } from "drizzle-orm";
import { createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { createStoreItem } from "../../server/actions/store.ts";
import { getDb } from "../../server/db/index.ts";
import {
  credits,
  eventCredits,
  eventGuests,
  profileFields,
  requirementParts,
  storeItemSizes,
  taskQuestions,
} from "../../server/db/schema.ts";
import { expect, test } from "../support/test";
import { back } from "./discard-helpers";
import { execMemberId } from "./events-helpers";
import { expectHydrated } from "./people-import-helpers";
import { cleanUpFields, makeField } from "./profile-fields-helpers";
import { THIS_TERM } from "./roster-helpers";
import { click, control, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  ENDED_ON_SERVER,
  makeMember,
  saveRefusedThenSignIn,
  startSession,
  tag,
  useOwnClientAddress,
  type Member,
} from "./signed-out-helpers";
import {
  byId,
  makeFormTask,
  newAudience,
  readQuestions,
  readSubmissions,
  sendAnswers,
} from "./task-forms-helpers";

// Rows a member added to a form, or removed from it, before their session
// ended: after signing in from "You're signed out" the list is as they left it,
// and saving changes the saved rows they meant, never another one.
//
// Each test makes its own member and records, so parallel tests share nothing.
needsDatabase();

test.beforeEach(({ context }) => useOwnClientAddress(context));
test.afterAll(cleanUpFields);

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const textbox = (page: Page, name: string) =>
  page.getByRole("textbox", { name, exact: true });
const saved = (page: Page) =>
  expect(page.getByText("Saved.", { exact: true })).toBeVisible();

// ---- A requirement's parts ---------------------------------------------------

async function makeRequirementWithParts(...names: string[]) {
  const made = await createRequirement(
    getDb(),
    { memberId: await execMemberId() },
    { name: `Parts ${tag()}`, kind: "hours", parts: names },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  return made.data.id as string;
}

const readParts = (requirementId: string) =>
  getDb()
    .select({ id: requirementParts.id, name: requirementParts.name })
    .from(requirementParts)
    .where(eq(requirementParts.requirementId, requirementId))
    .orderBy(asc(requirementParts.position));

/** The part fields hold these names, in this order, and there are no others. */
async function expectPartFields(page: Page, names: string[]) {
  for (const [i, name] of names.entries()) {
    await expect(textbox(page, `Part ${i + 1}`)).toHaveValue(name);
  }
  await expect(page.getByRole("textbox", { name: /^Part \d+$/ })).toHaveCount(
    names.length,
  );
}

test("Confirm a removed, a renamed and an added requirement part are all still so after signing in, and the renamed part keeps its credit", async ({
  context,
  page,
}, testInfo) => {
  const member = await makeMember("set-requirements");
  const id = await makeRequirementWithParts("Chapter", "Campus", "Community");
  const [chapter, campus, community] = await readParts(id);
  const [credit] = await getDb()
    .insert(credits)
    .values({
      requirementId: id,
      termId: THIS_TERM,
      memberId: member.id,
      partId: campus!.id,
      amount: 60,
    })
    .returning({ id: credits.id });

  await startSession(context, member);
  await page.goto(`/requirements/${id}/edit`);
  await expectPartFields(page, ["Chapter", "Campus", "Community"]);
  await click(button(page, "Remove part Chapter"));
  await textbox(page, "Part 1").fill("University");
  await click(button(page, "Add a part"));
  await textbox(page, "Part 3").fill("Nation");
  await ENDED_ON_SERVER.end(context, member);

  await saveRefusedThenSignIn(page, member, button(page, "Save changes"));
  await expectPartFields(page, ["University", "Community", "Nation"]);
  await shot(page, testInfo, "parts-back");
  expect(await readParts(id)).toEqual([chapter, campus, community]);

  await click(button(page, "Save changes"));
  await saved(page);
  const parts = await readParts(id);
  expect(parts.map((p) => p.name)).toEqual([
    "University",
    "Community",
    "Nation",
  ]);
  expect(parts[0]!.id).toBe(campus!.id);
  expect(parts[1]).toEqual(community);
  expect(parts.map((p) => p.id)).not.toContain(chapter!.id);
  const [kept] = await getDb()
    .select({ partId: credits.partId })
    .from(credits)
    .where(eq(credits.id, credit!.id));
  expect(kept!.partId).toBe(campus!.id);
});

test("Confirm a new requirement part that had in fact been saved shows once after signing in, and is saved once", async ({
  context,
  page,
}) => {
  const member = await makeMember("set-requirements");
  const id = await makeRequirementWithParts("Chapter");

  await startSession(context, member);
  await page.goto(`/requirements/${id}/edit`);
  await click(button(page, "Add a part"));
  await textbox(page, "Part 2").fill("Nation");
  // As if a save had reached the server and its answer never came back.
  const sentId = randomUUID();
  await getDb()
    .insert(requirementParts)
    .values({ id: sentId, requirementId: id, name: "Nation", position: 1 });
  await ENDED_ON_SERVER.end(context, member);

  await saveRefusedThenSignIn(page, member, button(page, "Save changes"));
  await expectPartFields(page, ["Chapter", "Nation"]);
  await click(button(page, "Save changes"));
  await saved(page);
  const parts = await readParts(id);
  expect(parts.map((p) => p.name)).toEqual(["Chapter", "Nation"]);
  expect(parts[1]!.id).toBe(sentId);
});

// ---- A store item's sizes ----------------------------------------------------

const readSizes = (itemId: string) =>
  getDb()
    .select({
      size: storeItemSizes.size,
      priceCents: storeItemSizes.priceCents,
    })
    .from(storeItemSizes)
    .where(eq(storeItemSizes.itemId, itemId))
    .orderBy(asc(storeItemSizes.position));

test("Confirm an added size and a changed price are still there after signing in, beside another officer's new price for a size left alone", async ({
  context,
  page,
}) => {
  const member = await makeMember("manage-the-store");
  const made = await createStoreItem(
    getDb(),
    { memberId: member.id },
    {
      name: `Shirt ${tag()}`,
      sizes: [
        { size: "S", price: "10.00" },
        { size: "M", price: "12.00" },
      ],
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const itemId = made.data.id as string;
  const size = page.getByRole("textbox", { name: "Size", exact: true });
  const price = page.getByRole("textbox", { name: "Price", exact: true });

  await startSession(context, member);
  await page.goto(`/store/${itemId}/edit`);
  await expect(size).toHaveCount(2);
  await price.nth(1).fill("22.00");
  await click(button(page, "Add size"));
  await size.nth(2).fill("L");
  await price.nth(2).fill("14.00");
  await ENDED_ON_SERVER.end(context, member);

  await saveRefusedThenSignIn(page, member, button(page, "Save changes"), () =>
    getDb()
      .update(storeItemSizes)
      .set({ priceCents: 1100 })
      .where(
        and(eq(storeItemSizes.itemId, itemId), eq(storeItemSizes.size, "S")),
      ),
  );
  await expect(size).toHaveCount(3);
  for (const [i, [name, cost]] of [
    ["S", "11.00"],
    ["M", "22.00"],
    ["L", "14.00"],
  ].entries()) {
    await expect(size.nth(i)).toHaveValue(name!);
    await expect(price.nth(i)).toHaveValue(cost!);
  }

  await click(button(page, "Save changes"));
  await saved(page);
  expect(await readSizes(itemId)).toEqual([
    { size: "S", priceCents: 1100 },
    { size: "M", priceCents: 2200 },
    { size: "L", priceCents: 1400 },
  ]);
});

test("Confirm a renamed size is still renamed after signing in, at the price another officer gave it meanwhile", async ({
  context,
  page,
}) => {
  const member = await makeMember("manage-the-store");
  const made = await createStoreItem(
    getDb(),
    { memberId: member.id },
    { name: `Hat ${tag()}`, sizes: [{ size: "M", price: "12.00" }] },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const itemId = made.data.id as string;
  const size = textbox(page, "Size");

  await startSession(context, member);
  await page.goto(`/store/${itemId}/edit`);
  await size.fill("Medium");
  await ENDED_ON_SERVER.end(context, member);

  await saveRefusedThenSignIn(page, member, button(page, "Save changes"), () =>
    getDb()
      .update(storeItemSizes)
      .set({ priceCents: 1500 })
      .where(eq(storeItemSizes.itemId, itemId)),
  );
  // The new name first: until it's typed back, the page shows what's saved.
  await expect(size).toHaveValue("Medium");
  await expect(textbox(page, "Price")).toHaveValue("15.00");

  await click(button(page, "Save changes"));
  await saved(page);
  expect(await readSizes(itemId)).toEqual([
    { size: "Medium", priceCents: 1500 },
  ]);
});

test("Confirm a size added and saved, then removed on a second visit, is still removed after signing in", async ({
  context,
  page,
}) => {
  const member = await makeMember("manage-the-store");
  const made = await createStoreItem(
    getDb(),
    { memberId: member.id },
    { name: `Scarf ${tag()}`, sizes: [{ size: "M", price: "12.00" }] },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const itemId = made.data.id as string;
  const size = textbox(page, "Size");
  // Through the page's own link, so nothing is loaded afresh.
  const editAgain = () =>
    click(page.getByRole("link", { name: "Edit item", exact: true }));

  await startSession(context, member);
  await page.goto(`/store/${itemId}`);
  await editAgain();
  await expect(size).toHaveCount(1);
  await click(button(page, "Add size"));
  await size.nth(1).fill("L");
  await textbox(page, "Price").nth(1).fill("14.00");
  await click(button(page, "Save changes"));
  await saved(page);
  await editAgain();
  await expect(size).toHaveCount(2);
  await click(button(page, "Remove L"));
  await ENDED_ON_SERVER.end(context, member);

  await saveRefusedThenSignIn(page, member, button(page, "Save changes"));
  await expect(size).toHaveCount(1);
  await click(button(page, "Save changes"));
  await saved(page);
  expect(await readSizes(itemId)).toEqual([{ size: "M", priceCents: 1200 }]);
});

test("Confirm a part added and saved, then removed on a second visit, is still removed after signing in", async ({
  context,
  page,
}) => {
  const member = await makeMember("set-requirements");
  const id = await makeRequirementWithParts("Chapter");
  const names = async () => (await readParts(id)).map((p) => p.name);
  // Through the page's own link, so nothing is loaded afresh.
  const editAgain = () =>
    click(page.getByRole("link", { name: "Edit", exact: true }));

  await startSession(context, member);
  await page.goto(`/requirements/${id}`);
  await editAgain();
  await expectPartFields(page, ["Chapter"]);
  await click(button(page, "Add a part"));
  await textbox(page, "Part 2").fill("Nation");
  await click(button(page, "Save changes"));
  await saved(page);
  await editAgain();
  await expectPartFields(page, ["Chapter", "Nation"]);
  await click(button(page, "Remove part Nation"));
  await ENDED_ON_SERVER.end(context, member);

  await saveRefusedThenSignIn(page, member, button(page, "Save changes"));
  await expectPartFields(page, ["Chapter"]);
  expect(await names()).toEqual(["Chapter", "Nation"]);
  await click(button(page, "Save changes"));
  await saved(page);
  expect(await names()).toEqual(["Chapter"]);
});

// ---- An event's credit -------------------------------------------------------

test("Confirm a changed credit row whose save had landed is listed once after signing in, and is saved once", async ({
  context,
  page,
}) => {
  const member = await makeMember("edit-all-calendars");
  const exec = { memberId: await execMemberId() };
  const makeRequirement = async (name: string) => {
    const made = await createRequirement(getDb(), exec, {
      name,
      kind: "hours",
    });
    if (!made.ok) throw new Error(JSON.stringify(made));
    return { id: made.data.id as string, name };
  };
  const first = await makeRequirement(`First ${tag()}`);
  const second = await makeRequirement(`Second ${tag()}`);
  const title = `Credit ${tag()}`;
  const made = await createEvent(getDb(), exec, {
    title,
    starts: "2030-03-02T14:00",
    ends: "2030-03-02T16:00",
    attendCredit: [{ requirementId: first.id, credit: "2h" }],
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  const eventId = made.data.id as string;
  const credit = () =>
    getDb()
      .select({
        requirementId: eventCredits.requirementId,
        amount: eventCredits.amount,
      })
      .from(eventCredits)
      .where(eq(eventCredits.eventId, eventId));
  const list = page.getByRole("group", {
    name: "Credit for attending",
    exact: true,
  });
  const requirement = list.getByLabel("Requirement", { exact: true });

  await startSession(context, member);
  await page.goto(`/events/${eventId}/edit`);
  await click(requirement);
  await click(page.getByRole("option", { name: second.name }));
  await expect(requirement).toContainText(second.name);
  // As if a save had reached the server and its answer never came back.
  await getDb()
    .update(eventCredits)
    .set({ requirementId: second.id })
    .where(eq(eventCredits.eventId, eventId));
  await page.getByLabel("Title").fill(`${title} moved`);
  await ENDED_ON_SERVER.end(context, member);

  await saveRefusedThenSignIn(page, member, button(page, "Save changes"));
  // The unsaved title first: until it's typed back, the rows are the saved ones.
  await expect(page.getByLabel("Title")).toHaveValue(`${title} moved`);
  await expect(requirement).toHaveCount(1);
  await expect(requirement).toContainText(second.name);
  await expect(list.getByLabel("Credit", { exact: true })).toHaveValue("2h");

  await click(button(page, "Save changes"));
  await expect(page).toHaveURL((url) => url.pathname === `/events/${eventId}`);
  expect(await credit()).toEqual([{ requirementId: second.id, amount: 120 }]);
});

// ---- A task form's questions -------------------------------------------------

/** Opens a closed question's row in the form editor. */
const questionRow = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(`^\\d+\\. ${name}`) });

test("Confirm a retitled, an added and a deleted form question are all still so after signing in, and the answered question keeps its answer", async ({
  context,
  page,
}, testInfo) => {
  const officer = await makeMember("create-tasks", "approve-form-answers");
  const { member: filler } = await newAudience();
  const task = await makeFormTask({
    officer: officer as Member & typeof filler,
    members: [filler],
    questions: [
      { kind: "short", label: "Full name" },
      { kind: "paragraph", label: "Notes" },
    ],
  });
  await sendAnswers(
    task.id,
    filler,
    byId(task.questions, { "Full name": "Ann Lee" }),
  );
  const nameId = task.questions[0]!.id;
  const question = textbox(page, "Question");
  const options = page.getByRole("textbox", { name: /^Option \d+$/ });

  await startSession(context, officer);
  await page.goto(`/tasks/${task.id}/form`);
  await click(questionRow(page, "Full name"));
  await question.fill("Legal name");
  await click(button(page, "Add question"));
  await expect(question).toHaveValue("");
  await question.fill("Shirt size");
  await page
    .getByRole("combobox", { name: "Type", exact: true })
    .selectOption({ label: "Multiple choice" });
  for (const [i, option] of ["Small", "Large"].entries()) {
    await click(button(page, "Add option"));
    await options.nth(i).fill(option);
  }
  await click(questionRow(page, "Notes"));
  await expect(question).toHaveValue("Notes");
  await click(
    page
      .getByRole("region", { name: /^Question \d+$/ })
      .getByRole("button", { name: "More", exact: true }),
  );
  await click(page.getByRole("menuitem", { name: "Delete" }));
  await expect(questionRow(page, "Notes")).toHaveCount(0);
  await ENDED_ON_SERVER.end(context, officer);

  await saveRefusedThenSignIn(page, officer, button(page, "Save form"));
  /** Opens the question, unless it's the one already open, and reads it. */
  const expectQuestion = (name: string) =>
    expect(async () => {
      const row = questionRow(page, name);
      if (await row.isVisible()) await click(row);
      await expect(question).toHaveValue(name, { timeout: 500 });
    }).toPass();
  await expectQuestion("Legal name");
  await expectQuestion("Shirt size");
  await expect(questionRow(page, "Legal name")).toBeVisible();
  await expect(questionRow(page, "Notes")).toHaveCount(0);
  await expect(options).toHaveCount(2);
  await expect(options.nth(0)).toHaveValue("Small");
  await expect(options.nth(1)).toHaveValue("Large");
  await shot(page, testInfo, "questions-back");

  await click(button(page, "Save form"));
  await saved(page);
  const questions = await readQuestions(task.id);
  expect(questions.map((q) => q.label)).toEqual(["Legal name", "Shirt size"]);
  expect(questions[0]!.id).toBe(nameId);
  const [sizes] = await getDb()
    .select({ options: taskQuestions.options })
    .from(taskQuestions)
    .where(eq(taskQuestions.id, questions[1]!.id));
  expect(sizes!.options).toMatchObject({
    choices: [{ label: "Small" }, { label: "Large" }],
  });
  const [submission] = await readSubmissions(task.id);
  expect((submission!.answers as Record<string, string>)[nameId]).toBe(
    "Ann Lee",
  );
});

// ---- A profile field's options -----------------------------------------------

test("Confirm options added to a choice field are still there after signing in, and each is saved once", async ({
  context,
  page,
}) => {
  const member = await makeMember("change-chapter-settings");
  const field = await makeField("Shirt", {
    kind: "choice",
    options: ["Alpha"],
  });
  const options = ["Alpha", "Bravo", "Charlie"];

  await startSession(context, member);
  await page.goto(`/settings/chapter/profile-fields/${field.id}`);
  await expect(textbox(page, "Option 1")).toHaveValue("Alpha");
  await click(button(page, "Add option"));
  await textbox(page, "Option 2").fill("Bravo");
  await click(button(page, "Add option"));
  await textbox(page, "Option 3").fill("Charlie");
  await ENDED_ON_SERVER.end(context, member);

  await saveRefusedThenSignIn(page, member, button(page, "Save field"));
  for (const [i, option] of options.entries()) {
    await expect(textbox(page, `Option ${i + 1}`)).toHaveValue(option);
  }
  await expect(page.getByRole("textbox", { name: /^Option \d+$/ })).toHaveCount(
    3,
  );

  await click(button(page, "Save field"));
  await saved(page);
  const [row] = await getDb()
    .select({ options: profileFields.options })
    .from(profileFields)
    .where(eq(profileFields.id, field.id));
  expect(row!.options).toEqual(options);
});

test("Confirm a choice added and saved, then taken off after going Back, is still off after signing in, and Save field stores the list without it", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "the same at both widths");
  const member = await makeMember("change-chapter-settings");
  const field = await makeField("Cut", {
    kind: "choice",
    options: ["Alpha", "Bravo"],
  });
  const list = "/settings/chapter/profile-fields";
  const options = page.getByRole("textbox", { name: /^Option \d+$/ });
  const stored = async () => {
    const [row] = await getDb()
      .select({ options: profileFields.options })
      .from(profileFields)
      .where(eq(profileFields.id, field.id));
    return row!.options;
  };

  await startSession(context, member);
  // The list first, then on to the field, so that Back returns to the form.
  await page.goto(list);
  const link = page.getByRole("link", { name: field.name });
  await expectHydrated(link);
  await click(link);
  await expect(options).toHaveCount(2);
  await click(button(page, "Add option"));
  await textbox(page, "Option 3").fill("Charlie");
  await click(button(page, "Save field"));
  await saved(page);
  await expect(page).toHaveURL((url) => url.pathname === list);
  await expect.poll(stored).toEqual(["Alpha", "Bravo", "Charlie"]);

  await back(page);
  await expect(textbox(page, "Option 3")).toHaveValue("Charlie");
  await click(button(page, "Remove option 3"));
  await expect(options).toHaveCount(2);
  await ENDED_ON_SERVER.end(context, member);

  await saveRefusedThenSignIn(page, member, button(page, "Save field"));
  await expect(options).toHaveCount(2);
  await expect(options.nth(0)).toHaveValue("Alpha");
  await expect(options.nth(1)).toHaveValue("Bravo");

  await click(button(page, "Save field"));
  await saved(page);
  await expect.poll(stored).toEqual(["Alpha", "Bravo"]);
});

// ---- The Add guests dialog ---------------------------------------------------

async function openAddGuests(page: Page) {
  const direct = control(page, "Add guests").filter({ visible: true }).first();
  const more = page
    .getByRole("button", { name: "More actions" })
    .filter({ visible: true })
    .first();
  await expect(direct.or(more).first()).toBeVisible();
  if (await direct.isVisible()) {
    await click(direct);
  } else {
    await click(more);
    await click(page.getByRole("menuitem", { name: "Add guests" }));
  }
  const dialog = page.getByRole("dialog", { name: "Add guests" });
  await expect(dialog).toBeVisible();
  return dialog;
}

test("Confirm guests listed in Add guests are still listed after signing in, and adding them creates each once", async ({
  context,
  page,
}) => {
  const member = await makeMember();
  const requirement = await makeRequirementWithParts();
  const made = await createEvent(
    getDb(),
    { memberId: await execMemberId() },
    {
      title: `Guests ${tag()}`,
      starts: "2030-03-02T14:00",
      ends: "2030-03-02T16:00",
      attendCredit: [{ requirementId: requirement, credit: "1h" }],
      // Only an event's organiser and chairs are offered Add guests.
      organiserId: member.id,
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const eventId = made.data.id as string;
  // By name only, so nobody is sent an invitation.
  const guests = [`Sam Rivera ${tag()}`, `Alex Chen ${tag()}`];

  await startSession(context, member);
  await page.goto(`/events/${eventId}`);
  const dialog = await openAddGuests(page);
  const list = dialog.getByRole("list", { name: "Guests to add" });
  await click(dialog.getByRole("radio", { name: "By name only" }));
  for (const name of guests) {
    await dialog.getByLabel("Name", { exact: true }).fill(name);
    await click(dialog.getByRole("button", { name: "Add", exact: true }));
    await expect(list.getByText(name)).toBeVisible();
  }
  await ENDED_ON_SERVER.end(context, member);

  await saveRefusedThenSignIn(
    page,
    member,
    dialog.getByRole("button", { name: "Add 2 guests" }),
  );
  await openAddGuests(page);
  // Each row also shows the guest's initials, so a name is only part of it.
  await expect(list.getByRole("listitem")).toHaveText(
    guests.map((name) => new RegExp(name)),
  );

  await click(dialog.getByRole("button", { name: "Add 2 guests" }));
  await expect(page.getByText("Added 2 guests.")).toBeVisible();
  const rows = await getDb()
    .select({ name: eventGuests.name, email: eventGuests.email })
    .from(eventGuests)
    .where(eq(eventGuests.eventId, eventId));
  expect(rows.map((g) => [g.name, g.email]).sort()).toEqual(
    guests.map((name) => [name, null]).sort(),
  );
});
