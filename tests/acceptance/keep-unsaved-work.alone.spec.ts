import type { BrowserContext, Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import pg from "pg";
import { addDays } from "../../lib/term-dates.ts";
import { getDb } from "../../server/db/index.ts";
import {
  grants,
  groups,
  positionHolders,
  positions,
  rolePermissions,
  roles,
  terms,
} from "../../server/db/schema.ts";
import { R2_PORT } from "../support/ports.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  CHANGED,
  FAILED,
  NO_PERMISSION,
  changedFlash,
  expectChangedNotice,
  expectFocusInside,
  expectNoticeInside,
  expectWhyAtTop,
  flash,
  loadLatest,
  pressRenewing,
  replacesWarning,
  takeTheLatest,
  watchRequests,
} from "./keep-unsaved-work-helpers";
import { keepRows } from "./chapter-settings-helpers";
import { back } from "./discard-helpers";
import { leave } from "./leaving-helpers";
import { asksBeforeLeaving } from "./sign-out-helpers";
import {
  LIST as FIELDS,
  cleanUpFields,
  makeField,
} from "./profile-fields-helpers";
import {
  THIS_TERM,
  main,
  makeAccountType,
  makeMember,
  tag,
} from "./roster-helpers";
import { holdSetupState, setPositions } from "./setup-checklist-helpers";
import { makeMember as makeOfficer } from "./signed-out-helpers";
import { SEEDED, click, control, needsDatabase } from "./shell-helpers";
import { solidPng } from "./test-files";
import { whileChangingPermissions } from "./two-step-reset-helpers";
import { makeAdminMember } from "./two-step-sign-in-helpers";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

// What someone typed or chose stays when their save is refused or asks first,
// even when the reply brings back a newer page: on a profile field, a term,
// Treasurer and President, the graduation order and the chapter's settings.
// A save refused for a reason says the reason, not that trying again may work.
// These are the whole chapter's, so the file runs apart from all other specs
// and puts everything back.

needsDatabase();

const sql = async <T = { id: string }>(text: string, values: unknown[] = []) =>
  (await getDb().$client.query(text, values)).rows as T[];

/** Run after each test, newest first. */
let undo: (() => Promise<unknown>)[] = [];

test.beforeEach(async ({ context }, testInfo) => {
  if (!process.env.DATABASE_URL) return;
  undo = [await holdSetupState(testInfo)];
  await signIn(context, SEEDED.admin);
});
test.afterEach(async () => {
  // Every step runs, so one that fails leaves the rest put back.
  const failed: unknown[] = [];
  for (const step of undo.reverse()) {
    await step().catch((error) => failed.push(error));
  }
  undo = [];
  expect(failed).toEqual([]);
});

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const save = (page: Page, name = "Save changes") =>
  page.getByRole("button", { name, exact: true }).filter({ visible: true });
const savedToast = (page: Page) =>
  page.getByText("Saved.", { exact: true }).first();

// ---- A profile field ------------------------------------------------------------

const NOBODY_CHOSEN =
  /Choose who can see it: account types, groups or positions\./;
const askAtOnboarding = (page: Page) =>
  page.getByRole("checkbox", { name: "Ask for it during onboarding" });
const fieldName = (page: Page) => page.getByLabel("Name", { exact: true });
const visibility = (page: Page) =>
  page.getByLabel("Who can see it", { exact: true });

async function openField(page: Page) {
  undo.push(cleanUpFields);
  const field = await makeField("Kept");
  await page.goto(`${FIELDS}/${field.id}`);
  await expect(fieldName(page)).toHaveValue(field.name);
  return field;
}

/** A new name, and "Only some people" with nobody chosen, which is refused. */
async function typeRefusedField(page: Page, name: string) {
  await fieldName(page).fill(name);
  await visibility(page).selectOption("some");
}

async function expectFieldKept(page: Page, name: string) {
  await expect(page.getByText(NOBODY_CHOSEN)).toBeVisible();
  await expect(fieldName(page)).toHaveValue(name);
  await expect(visibility(page)).toHaveValue("some");
}

const changeField = (id: string) =>
  sql("update profile_fields set ask_during_onboarding = true where id = $1", [
    id,
  ]);

test("Confirm a profile field changed by someone else keeps what was typed when its save is refused, and Load the latest shows theirs", async ({
  page,
}) => {
  const field = await openField(page);
  await changeField(field.id);
  const typed = `Typed ${tag()}`;
  await typeRefusedField(page, typed);
  await pressRenewing(page, save(page, "Save field"));

  await expectFieldKept(page, typed);
  await expect(askAtOnboarding(page)).not.toBeChecked();
  await expectChangedNotice(page);

  await takeTheLatest(page);
  await expect(fieldName(page)).toHaveValue(field.name);
  await expect(visibility(page)).toHaveValue("everyone");
  await expect(askAtOnboarding(page)).toBeChecked();
});

test("Confirm a refused save of a profile field nobody else changed keeps what was typed with no notice, and it saves once corrected", async ({
  page,
}) => {
  const field = await openField(page);
  const typed = `Typed ${tag()}`;
  await typeRefusedField(page, typed);
  await pressRenewing(page, save(page, "Save field"));

  await expectFieldKept(page, typed);
  await expect(changedFlash(page)).toHaveCount(0);

  await visibility(page).selectOption("officers");
  await click(save(page, "Save field"));
  await expect(page).toHaveURL(new RegExp(`${FIELDS}$`));
  await page.goto(`${FIELDS}/${field.id}`);
  await expect(fieldName(page)).toHaveValue(typed);
  await expect(visibility(page)).toHaveValue("officers");
});

test("Confirm leaving a profile field after a refused save and coming back shows what's saved, not what was kept", async ({
  page,
}) => {
  const field = await openField(page);
  await changeField(field.id);
  await typeRefusedField(page, `Typed ${tag()}`);
  await pressRenewing(page, save(page, "Save field"));
  await expectChangedNotice(page);

  // Through HQ's own links, so nothing is loaded from nothing.
  await click(control(main(page), "Cancel").filter({ visible: true }).first());
  await leave(page);
  await expect(page).toHaveURL(new RegExp(`${FIELDS}$`));
  await click(control(main(page), new RegExp(field.name)).first());
  await expect(fieldName(page)).toHaveValue(field.name);
  await expect(visibility(page)).toHaveValue("everyone");
  await expect(askAtOnboarding(page)).toBeChecked();
  await expect(changedFlash(page)).toHaveCount(0);
  await expect(page.getByText(NOBODY_CHOSEN)).toHaveCount(0);
});

// ---- A term ----------------------------------------------------------------------

const TERMS = "/settings/chapter/terms";
const TAKEN = "There's already a term called Fall 2026.";

/** A term of the test's own, far from every other. */
async function openTerm(page: Page) {
  const name = `Kept term ${tag()}`;
  const [made] = await sql(
    "insert into terms (name, starts_on, ends_on) values ($1, '2041-01-10', '2041-05-10') returning id",
    [name],
  );
  const id = made!.id;
  undo.push(async () => {
    await sql("delete from term_starts where term_id = $1", [id]);
    await sql("delete from terms where id = $1", [id]);
  });
  await page.goto(`${TERMS}/${id}`);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(name);
  return { id, name };
}

const lastDay = (page: Page) => page.getByLabel("Last day", { exact: true });
const theirLastDay = addDays("2041-05-10", 7);
const changeTerm = (id: string) =>
  sql("update terms set ends_on = $2 where id = $1", [id, theirLastDay]);

/** This form saves only what was changed on it, so nothing of theirs is replaced. */
async function expectTermNotice(page: Page) {
  await expect(changedFlash(page)).toBeVisible();
  await expect(loadLatest(page)).toBeVisible();
  await expect(replacesWarning(page)).toHaveCount(0);
}

async function saveTakenName(page: Page) {
  await page.getByLabel("Name", { exact: true }).fill("Fall 2026");
  await pressRenewing(page, save(page));
  await expect(page.getByText(TAKEN)).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
    "Fall 2026",
  );
}

test("Confirm a term changed by someone else keeps what was typed when its name is refused, and Load the latest shows theirs", async ({
  page,
}) => {
  const term = await openTerm(page);
  await changeTerm(term.id);
  await saveTakenName(page);
  await expect(lastDay(page)).toHaveValue("2041-05-10");
  await expectTermNotice(page);

  await takeTheLatest(page);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(term.name);
  await expect(lastDay(page)).toHaveValue(theirLastDay);
});

test("Confirm correcting a term's name after someone else moved its last day saves the name and leaves their day", async ({
  page,
}) => {
  const term = await openTerm(page);
  await changeTerm(term.id);
  await saveTakenName(page);
  await expectTermNotice(page);

  const typed = `Typed term ${tag()}`;
  await page.getByLabel("Name", { exact: true }).fill(typed);
  await click(save(page));
  await expect(page).toHaveURL(new RegExp(`${TERMS}$`));
  await page.goto(`${TERMS}/${term.id}`);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(typed);
  await expect(lastDay(page)).toHaveValue(theirLastDay);
});

test("Confirm a refused name for a term nobody else changed stays with no notice, and it saves once corrected", async ({
  page,
}) => {
  const term = await openTerm(page);
  await saveTakenName(page);
  await expect(changedFlash(page)).toHaveCount(0);

  const typed = `Typed term ${tag()}`;
  await page.getByLabel("Name", { exact: true }).fill(typed);
  await click(save(page));
  await expect(page).toHaveURL(new RegExp(`${TERMS}$`));
  await page.goto(`${TERMS}/${term.id}`);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(typed);
});

/**
 * A long-over term in which someone can change permissions, so an officer who
 * can't is refused as a whole when they move it to years far ahead.
 */
async function withTermThatGivesPermissions(
  body: (term: { id: string; name: string }) => Promise<void>,
) {
  const db = getDb();
  const t = tag();
  const holder = await makeMember({ lastName: `Holds${t}` });
  const year = 1100 + Math.floor(Math.random() * 700);
  // Held so no test that counts who can change permissions sees the role.
  await whileChangingPermissions([], async () => {
    const name = `Old term ${t}`;
    const [term] = await db
      .insert(terms)
      .values({
        name,
        startsOn: `${year}-01-10`,
        endsOn: `${year}-05-20`,
      })
      .returning({ id: terms.id });
    const [role] = await db
      .insert(roles)
      .values({ name: `Gives permissions ${t}` })
      .returning({ id: roles.id });
    try {
      await db
        .insert(rolePermissions)
        .values({ roleId: role!.id, permission: "change-permissions" });
      await db
        .insert(grants)
        .values({ roleId: role!.id, termId: term!.id, memberId: holder.id });
      await body({ id: term!.id, name });
    } finally {
      await db.delete(grants).where(eq(grants.roleId, role!.id));
      await db
        .delete(rolePermissions)
        .where(eq(rolePermissions.roleId, role!.id));
      await db.delete(roles).where(eq(roles.id, role!.id));
      await db.delete(terms).where(eq(terms.id, term!.id));
    }
  });
}

/**
 * Moves the open term to years far ahead, which is refused as a whole.
 * `meanwhile` is what happens to it after it opened and before the save.
 */
async function saveRefusedDates(
  page: Page,
  meanwhile: () => Promise<unknown> = async () => {},
) {
  const first = page.getByLabel("First day").filter({ visible: true });
  const last = lastDay(page).filter({ visible: true });
  await expect(first).toBeVisible();
  await meanwhile();
  const year = 3000 + Math.floor(Math.random() * 6000);
  await first.fill(`${year}-08-10`);
  await last.fill(`${year}-12-10`);
  await pressRenewing(page, save(page));

  await expect(
    page.getByText(/can save these dates/).filter({ visible: true }),
  ).toBeVisible();
  await expect(first).toHaveValue(`${year}-08-10`);
  await expect(last).toHaveValue(`${year}-12-10`);
}

/** Someone else renames the open term, then these dates are refused. */
async function expectRefusedDatesFocusChanged(page: Page, id: string) {
  await saveRefusedDates(page, () =>
    sql("update terms set name = $2 where id = $1", [
      id,
      `Renamed term ${tag()}`,
    ]),
  );
  await expect(flash(page, CHANGED)).toBeFocused();
}

test("Confirm a term's dates refused as a whole with nobody else's change put focus on why, with no notice", async ({
  context,
  page,
}) => {
  const officer = await makeOfficer("change-term-dates");
  await context.clearCookies();
  await signIn(context, officer.email);
  await withTermThatGivesPermissions(async (term) => {
    await page.goto(`${TERMS}/${term.id}`);
    await saveRefusedDates(page);

    const why = flash(page, "can save these dates");
    await expect(why).toBeFocused();
    await expect(why).toBeInViewport();
    await expect(changedFlash(page)).toHaveCount(0);
  });
});

test("Confirm a term's dates refused as a whole after someone else changed it put focus on the changed notice", async ({
  context,
  page,
}) => {
  const officer = await makeOfficer("change-term-dates");
  await context.clearCookies();
  await signIn(context, officer.email);
  await withTermThatGivesPermissions(async (term) => {
    await page.goto(`${TERMS}/${term.id}`);
    await expectRefusedDatesFocusChanged(page, term.id);
  });
});

test("Confirm after deleting a term from its question, a refused save of another someone else changed still puts focus on the notice", async ({
  context,
  page,
}) => {
  const officer = await makeOfficer(
    "change-chapter-settings",
    "change-term-dates",
  );
  await context.clearCookies();
  await signIn(context, officer.email);
  await withTermThatGivesPermissions(async (term) => {
    await openTerm(page);
    // Gone after a reload, which would also drop the page being left.
    await page.evaluate(() => {
      document.documentElement.dataset.sameDocument = "yes";
    });
    await click(button(page, "Delete term…"));
    await click(
      page
        .getByRole("dialog")
        .getByRole("button", { name: "Delete term", exact: true }),
    );
    await expect(page).toHaveURL(new RegExp(`${TERMS}$`));
    await click(
      page.getByRole("main").getByRole("link", { name: new RegExp(term.name) }),
    );
    await expect(page).toHaveURL(new RegExp(`${TERMS}/${term.id}$`));
    await expect(page.locator("html")).toHaveAttribute(
      "data-same-document",
      "yes",
    );
    await expectRefusedDatesFocusChanged(page, term.id);
  });
});

test("Confirm coming back to a term after its name was refused leaves focus alone", async ({
  page,
}) => {
  const term = await openTerm(page);
  const name = page
    .getByLabel("Name", { exact: true })
    .filter({ visible: true });
  await saveTakenName(page);
  await expect(name).toBeFocused();

  await click(control(main(page), "Cancel").filter({ visible: true }).first());
  await leave(page);
  await expect(page).toHaveURL(new RegExp(`${TERMS}$`));
  const settled = watchRequests(page);
  // Back finds the form as it was left. Opened by its link it would be new.
  await back(page);
  await expect(page).toHaveURL(new RegExp(`${TERMS}/${term.id}$`));
  await expect(page.getByText(TAKEN).filter({ visible: true })).toBeVisible();
  await settled();
  await expect(name).not.toBeFocused();
});

// ---- Treasurer and President ---------------------------------------------------

const POSITIONS = "/settings/chapter/positions";

/** Two held positions of the test's own; the first is Treasurer, and nobody is President. */
async function openPositions(page: Page, path = POSITIONS) {
  const db = getDb();
  const [group] = await db
    .insert(groups)
    .values({ name: `Offices ${tag()}` })
    .returning({ id: groups.id });
  undo.push(async () => {
    await sql(
      "delete from position_holders where position_id in (select id from positions where group_id = $1)",
      [group!.id],
    );
    await sql("delete from positions where group_id = $1", [group!.id]);
    await sql("delete from groups where id = $1", [group!.id]);
  });
  const office = async (title: string) => {
    const t = tag();
    const name = `${title} ${t}`;
    const [position] = await db
      .insert(positions)
      .values({ groupId: group!.id, name })
      .returning({ id: positions.id });
    const member = await makeMember({ lastName: `${title}${t}` });
    await db.insert(positionHolders).values({
      positionId: position!.id,
      memberId: member.id,
      termId: THIS_TERM,
    });
    return { id: position!.id, name };
  };
  const purser = await office("Purser");
  const chief = await office("Chief");
  undo.push(await setPositions(purser.id, null));
  await page.goto(path);
  await expect(picked(page, "Treasurer")).toHaveText(new RegExp(purser.name));
  return { purser, chief };
}

const select = (page: Page, label: "Treasurer" | "President") =>
  page.getByRole("combobox", { name: new RegExp(`^${label}`) });
const picked = (page: Page, label: "Treasurer" | "President") =>
  select(page, label).locator("option:checked");

/** The question about who starts and stops seeing every budget. */
const ask = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog")).first();

async function chooseAndBeAsked(page: Page, positionId: string) {
  await select(page, "President").selectOption(positionId);
  await pressRenewing(page, save(page).first());
  await expect(ask(page)).toBeVisible();
}

test("Confirm Treasurer and President changed by someone else keep the choice through the question, and Load the latest shows theirs", async ({
  page,
}) => {
  const { purser, chief } = await openPositions(page);
  // Someone else makes the second position Treasurer.
  await setPositions(chief.id, null);
  await chooseAndBeAsked(page, purser.id);
  await expectNoticeInside(ask(page));
  await expectFocusInside(ask(page));

  await click(ask(page).getByRole("button", { name: "Cancel" }));
  await expect(picked(page, "President")).toHaveText(new RegExp(purser.name));
  await expect(picked(page, "Treasurer")).toHaveText(new RegExp(purser.name));
  await expectChangedNotice(page);

  await takeTheLatest(page);
  await expect(picked(page, "Treasurer")).toHaveText(new RegExp(chief.name));
  await expect(picked(page, "President")).not.toHaveText(
    new RegExp(purser.name),
  );
});

test("Confirm Treasurer and President nobody else changed keep the choice through the question with no notice, and save once agreed", async ({
  page,
}) => {
  const { chief } = await openPositions(page);
  await chooseAndBeAsked(page, chief.id);
  await expect(changedFlash(page)).toHaveCount(0);
  await click(ask(page).getByRole("button", { name: "Cancel" }));
  await expect(picked(page, "President")).toHaveText(new RegExp(chief.name));

  await click(save(page).first());
  await click(ask(page).getByRole("button", { name: "Save changes" }));
  await expect(savedToast(page)).toBeVisible();
  await page.goto(POSITIONS);
  await expect(picked(page, "President")).toHaveText(new RegExp(chief.name));
});

test("Confirm Treasurer and President keep the picks and say why when the permission was taken away, though only the question was asked for", async ({
  context,
  page,
}) => {
  const officer = await makeOfficer("change-permissions");
  await context.clearCookies();
  await signIn(context, officer.email);
  const { purser, chief } = await openPositions(page);
  await sql("delete from grants where member_id = $1", [officer.id]);
  await select(page, "President").selectOption(chief.id);
  await pressRenewing(page, save(page).first());

  await expect(flash(page, NO_PERMISSION)).toBeFocused();
  await expect(picked(page, "President")).toHaveText(new RegExp(chief.name));
  await expect(picked(page, "Treasurer")).toHaveText(new RegExp(purser.name));

  await page.goto(POSITIONS);
  await expect(
    page.getByText("You don't have permission to see this."),
  ).toBeVisible();
});

// ---- The graduation order --------------------------------------------------------

const TYPES = "/settings/chapter/account-types";
const REFUSED = /Couldn't save|was removed/;

/** The order as the Graduation order box lists it. */
const listed = async (page: Page) =>
  (
    await main(page)
      .getByRole("button", { name: /from the graduation order$/ })
      .evaluateAll((all) => all.map((b) => b.getAttribute("aria-label") ?? ""))
  ).map((label) =>
    label.replace(/^Remove (.*) from the graduation order$/, "$1"),
  );

const place = (id: string, at: number | null) =>
  sql("update account_types set graduation_place = $2 where id = $1", [id, at]);

/**
 * An order of two types of the test's own, with a third to add. The chapter's
 * order is held and put back.
 */
async function openOrder(page: Page) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  undo.push(() => client.end());
  await client.query("select pg_advisory_lock(hashtext('graduation-order'))");
  const found = await sql<{ id: string; at: number }>(
    "select id, graduation_place as at from account_types where graduation_place is not null",
  );
  const t = tag();
  const types: Awaited<ReturnType<typeof makeAccountType>>[] = [];
  for (const name of [`First ${t}`, `Second ${t}`, `Third ${t}`]) {
    types.push(await makeAccountType(name));
  }
  undo.push(async () => {
    await sql("update account_types set graduation_place = null");
    for (const { id, at } of found) await place(id, at);
    await sql(
      "update account_types set deleted_at = now() where id = any($1)",
      [types.map((x) => x.id)],
    );
  });
  const [first, second, third] = types as [
    (typeof types)[number],
    (typeof types)[number],
    (typeof types)[number],
  ];
  await sql("update account_types set graduation_place = null");
  await place(first.id, 1);
  await place(second.id, 2);
  await page.goto(TYPES);
  await expect.poll(() => listed(page)).toEqual([first.name, second.name]);
  return { first, second, third };
}

async function addToOrder(page: Page, name: string) {
  await click(button(page, "Add an account type"));
  await click(page.getByRole("menuitem", { name, exact: true }));
}

test("Confirm a graduation order changed by someone else keeps what was chosen when its save is refused, and Load the latest shows theirs", async ({
  page,
}) => {
  const { first, second, third } = await openOrder(page);
  await addToOrder(page, third.name);
  // Someone else swaps the two and deletes the type being added.
  await place(first.id, 2);
  await place(second.id, 1);
  await sql("update account_types set deleted_at = now() where id = $1", [
    third.id,
  ]);
  await pressRenewing(page, save(page));

  await expect(page.getByText(REFUSED).first()).toBeVisible();
  expect(await listed(page)).toEqual([first.name, second.name, third.name]);
  await expectChangedNotice(page);
  // Why it was refused is said on its own, so this notice doesn't take focus.
  await expect(flash(page, CHANGED)).not.toBeFocused();

  await takeTheLatest(page);
  await expect.poll(() => listed(page)).toEqual([second.name, first.name]);
});

test("Confirm a graduation order nobody else changed saves with no notice and keeps what was chosen", async ({
  page,
}) => {
  const { first, second, third } = await openOrder(page);
  await addToOrder(page, third.name);
  await pressRenewing(page, save(page));

  await expect(changedFlash(page)).toHaveCount(0);
  const chosen = [first.name, second.name, third.name];
  expect(await listed(page)).toEqual(chosen);
  await page.goto(TYPES);
  await expect.poll(() => listed(page)).toEqual(chosen);
});

test("Confirm a graduation order whose permission was taken away keeps what was chosen, with focus on why", async ({
  context,
  page,
}) => {
  const officer = await makeOfficer("change-chapter-settings");
  await context.clearCookies();
  await signIn(context, officer.email);
  const { first, second, third } = await openOrder(page);
  await addToOrder(page, third.name);
  await sql("delete from grants where member_id = $1", [officer.id]);
  await pressRenewing(page, save(page));

  await expect(flash(page, NO_PERMISSION)).toBeFocused();
  expect(await listed(page)).toEqual([first.name, second.name, third.name]);
});

test("Confirm correcting a refused graduation order saves it", async ({
  page,
}) => {
  const { first, second, third } = await openOrder(page);
  await addToOrder(page, third.name);
  await sql("update account_types set deleted_at = now() where id = $1", [
    third.id,
  ]);
  await pressRenewing(page, save(page));
  await expect(page.getByText(REFUSED).first()).toBeVisible();

  await click(button(page, `Remove ${third.name} from the graduation order`));
  await click(button(page, `Move ${second.name} up`));
  await click(save(page));
  await expect(savedToast(page)).toBeVisible();
  await page.goto(TYPES);
  await expect.poll(() => listed(page)).toEqual([second.name, first.name]);
});

/** The … menu on an account type's row. */
const rowMenu = (page: Page, name: string) =>
  page
    .getByRole("button", { name: `More for ${name}`, exact: true })
    .filter({ visible: true })
    .first();

/**
 * A third type picked for the order and not saved, with four types next to each
 * other at the end of the list above: the two in the order, the one picked and
 * one outside it. With `refused`, a save has been refused first, because a type
 * also picked was deleted meanwhile.
 */
async function pickedOrder(page: Page, refused: boolean) {
  const places = await sql<{ id: string; at: number }>(
    "select id, sort_order as at from account_types",
  );
  undo.push(async () => {
    for (const { id, at } of places) {
      await sql("update account_types set sort_order = $2 where id = $1", [
        id,
        at,
      ]);
    }
  });
  const { first, second, third } = await openOrder(page);
  const spare = await makeAccountType(`Spare ${tag()}`);
  const doomed = await makeAccountType(`Doomed ${tag()}`);
  undo.push(() =>
    sql("update account_types set deleted_at = now() where id = any($1)", [
      [spare.id, doomed.id],
    ]),
  );
  for (const [i, type] of [first, second, third, spare].entries()) {
    await sql("update account_types set sort_order = $2 where id = $1", [
      type.id,
      100_000 + i,
    ]);
  }
  await page.reload();
  await addToOrder(page, third.name);
  if (refused) {
    await addToOrder(page, doomed.name);
    await sql("update account_types set deleted_at = now() where id = $1", [
      doomed.id,
    ]);
    await pressRenewing(page, save(page));
    await expect(page.getByText(REFUSED).first()).toBeVisible();
  }
  /** The order on screen, leaving aside the type deleted to refuse the save. */
  const kept = async () =>
    (await listed(page)).filter((name) => name !== doomed.name);
  await expect.poll(kept).toEqual([first.name, second.name, third.name]);
  return { first, second, third, spare, kept };
}

async function deleteType(page: Page, name: string) {
  await click(rowMenu(page, name));
  await click(page.getByRole("menuitem", { name: "Delete…" }));
  const dialog = page.getByRole("dialog", { name: `Delete ${name}?` });
  await click(dialog.getByRole("button", { name: "Delete account type" }));
  await expect(dialog).toBeHidden();
  await expect(rowMenu(page, name)).toHaveCount(0);
}

for (const [when, refused] of [
  ["", false],
  [" after a refused save", true],
] as const) {
  test(`Confirm a graduation order picked and not saved${when} stays picked when an account type is moved in the list above`, async ({
    page,
  }) => {
    const { first, second, third, kept } = await pickedOrder(page, refused);
    const y = async (name: string) =>
      (await rowMenu(page, name).boundingBox())?.y ?? NaN;
    const settled = watchRequests(page);
    await click(rowMenu(page, first.name));
    await click(page.getByRole("menuitem", { name: "Move down" }));
    await expect(page.getByText("Moved.", { exact: true })).toBeVisible();
    await expect
      .poll(async () => (await y(second.name)) < (await y(first.name)))
      .toBe(true);
    await settled();
    expect(await kept()).toEqual([first.name, second.name, third.name]);
    expect(await asksBeforeLeaving(page)).toBe(true);
  });

  test(`Confirm a graduation order picked and not saved${when} stays picked when an account type outside it is deleted`, async ({
    page,
  }) => {
    const { first, second, third, spare, kept } = await pickedOrder(
      page,
      refused,
    );
    const settled = watchRequests(page);
    await deleteType(page, spare.name);
    await settled();
    expect(await kept()).toEqual([first.name, second.name, third.name]);
    expect(await asksBeforeLeaving(page)).toBe(true);
  });

  test(`Confirm a graduation order picked and not saved${when} loses only the deleted type when one in it is deleted`, async ({
    page,
  }) => {
    const { first, second, third, kept } = await pickedOrder(page, refused);
    const settled = watchRequests(page);
    await deleteType(page, second.name);
    await settled();
    expect(await kept()).toEqual([first.name, third.name]);
    expect(await asksBeforeLeaving(page)).toBe(true);
  });
}

test("Confirm an account type moved after a refused graduation order shows in its new place", async ({
  page,
}) => {
  // Moving one writes every type's place.
  const places = await sql<{ id: string; at: number }>(
    "select id, sort_order as at from account_types",
  );
  undo.push(async () => {
    for (const { id, at } of places) {
      await sql("update account_types set sort_order = $2 where id = $1", [
        id,
        at,
      ]);
    }
  });
  const { first, second, third } = await openOrder(page);
  // Next to each other at the end of the list.
  for (const [i, type] of [first, second, third].entries()) {
    await sql("update account_types set sort_order = $2 where id = $1", [
      type.id,
      100_000 + i,
    ]);
  }
  await page.reload();
  const y = async (name: string) =>
    (await rowMenu(page, name).boundingBox())?.y ?? NaN;
  const expectAbove = (upper: string, lower: string) =>
    expect
      .poll(async () => (await y(upper)) < (await y(lower)), {
        message: `${upper} is above ${lower}`,
      })
      .toBe(true);
  await expectAbove(first.name, second.name);
  await addToOrder(page, third.name);
  await sql("update account_types set deleted_at = now() where id = $1", [
    third.id,
  ]);
  await pressRenewing(page, save(page));
  await expect(page.getByText(REFUSED).first()).toBeVisible();

  await click(rowMenu(page, first.name));
  await click(page.getByRole("menuitem", { name: "Move down" }));
  await expect(page.getByText("Moved.", { exact: true })).toBeVisible();
  await expectAbove(second.name, first.name);
});

// ---- A save refused for a reason -------------------------------------------------

const settingRows = (names: string[]) =>
  sql<{ name: string; value: string }>(
    "select name, value from chapter_settings where name = any($1) order by name",
    [names],
  );

/** Signs in an officer with this one permission in place of the admin. */
async function signInOfficer(
  context: BrowserContext,
  permission: "change-chapter-settings" | "manage-the-roster",
) {
  const officer = await makeOfficer(permission);
  await context.clearCookies();
  await signIn(context, officer.email);
  return officer;
}

type Filled = {
  firstField: Locator;
  submit: Locator;
  expectKept: () => Promise<void>;
  /** What the database holds of this form, the same before and after. */
  stored: () => Promise<unknown>;
};

const CHECK_IN_ROWS = [
  "checkInQr",
  "checkInPhoto",
  "checkInTyped",
  "checkInNearMeters",
  "checkInWithoutSignUp",
];
const EVENT_ROWS = ["cancelAfterStart", "chairsCanEditEvents"];
const GENERAL_ROWS = [
  "name",
  "appName",
  "timeZone",
  "color",
  "workspaceDomain",
  "progressSoFar",
  "contactEmail",
  "logoFileKey",
];
const MONEY_ROWS = ["venmoAccount"];

async function keepSettings(names: string[]) {
  undo.push(await keepRows(names));
}

async function toggle(box: Locator) {
  const was = await box.isChecked();
  await click(box);
  await expect(box).toBeChecked({ checked: !was });
  return () => expect(box).toBeChecked({ checked: !was });
}

async function fillGeneral(page: Page): Promise<Filled> {
  await keepSettings(GENERAL_ROWS);
  await page.goto("/settings/chapter/general");
  const replies = page.getByLabel(/^Address for replies/);
  const typed = `replies-${tag()}@example.test`;
  await replies.fill(typed);
  return {
    firstField: page.getByLabel("App name", { exact: true }),
    submit: save(page),
    expectKept: () => expect(replies).toHaveValue(typed),
    stored: () => settingRows(GENERAL_ROWS),
  };
}

async function fillMoney(page: Page): Promise<Filled> {
  await keepSettings(MONEY_ROWS);
  await page.goto("/settings/chapter/money");
  const account = page.getByLabel("Venmo account", { exact: true });
  const typed = `@kept-${tag()}`;
  await account.fill(typed);
  return {
    firstField: account,
    submit: save(page),
    expectKept: () => expect(account).toHaveValue(typed),
    stored: () => settingRows(MONEY_ROWS),
  };
}

const SETTINGS_FORMS: [string, (page: Page) => Promise<Filled>][] = [
  [
    "Check-in",
    async (page) => {
      await keepSettings(CHECK_IN_ROWS);
      await page.goto("/settings/chapter/check-in");
      const photo = page.getByRole("checkbox", { name: "Send a photo" });
      return {
        expectKept: await toggle(photo),
        firstField: page.getByRole("checkbox", { name: /^Scan a QR code/ }),
        submit: save(page),
        stored: () => settingRows(CHECK_IN_ROWS),
      };
    },
  ],
  [
    "Events",
    async (page) => {
      await keepSettings(EVENT_ROWS);
      await page.goto("/settings/chapter/events");
      const late = page.getByRole("checkbox", {
        name: /Events can be cancelled after they start/,
      });
      return {
        expectKept: await toggle(late),
        firstField: page.getByRole("checkbox", {
          name: /Chairs can edit their events/,
        }),
        submit: save(page),
        stored: () => settingRows(EVENT_ROWS),
      };
    },
  ],
  ["General", fillGeneral],
  ["Money", fillMoney],
];

async function expectNoPermissionSaid(page: Page, form: Filled) {
  await expectWhyAtTop(page, NO_PERMISSION, form.firstField);
  await form.expectKept();
}

async function saveWithoutPermission(
  page: Page,
  memberId: string,
  form: Filled,
) {
  const before = await form.stored();
  await sql("delete from grants where member_id = $1", [memberId]);
  await pressRenewing(page, form.submit);
  await expectNoPermissionSaid(page, form);
  expect(await form.stored()).toEqual(before);
}

for (const [name, fill] of SETTINGS_FORMS) {
  test(`Confirm the ${name} settings keep what was chosen and say why when the permission was taken away, with focus on why`, async ({
    context,
    page,
  }) => {
    const officer = await signInOfficer(context, "change-chapter-settings");
    await saveWithoutPermission(page, officer.id, await fill(page));
  });
}

test("Confirm a new profile field keeps what was typed and says why when the permission was taken away, with focus on why", async ({
  context,
  page,
}) => {
  const officer = await signInOfficer(context, "change-chapter-settings");
  const typed = `Typed ${tag()}`;
  undo.push(() => sql("delete from profile_fields where name = $1", [typed]));
  await page.goto(`${FIELDS}/new`);
  await fieldName(page).fill(typed);
  await saveWithoutPermission(page, officer.id, {
    firstField: fieldName(page),
    submit: save(page, "Add field"),
    expectKept: () => expect(fieldName(page)).toHaveValue(typed),
    stored: () => sql("select id from profile_fields where name = $1", [typed]),
  });
});

test("Confirm Edit profile of someone else keeps what was typed and says why when the permission was taken away, with focus on why", async ({
  context,
  page,
}) => {
  const officer = await signInOfficer(context, "manage-the-roster");
  const member = await makeMember({ lastName: `Edited${tag()}` });
  await page.goto(`/members/${member.id}/edit`);
  const preferred = page.getByLabel(/^Preferred first name/);
  const typed = `Typed ${tag()}`;
  await preferred.fill(typed);
  await saveWithoutPermission(page, officer.id, {
    firstField: preferred,
    submit: save(page),
    expectKept: () => expect(preferred).toHaveValue(typed),
    stored: () =>
      sql("select preferred_first_name from members where id = $1", [
        member.id,
      ]),
  });
});

// ---- The setup step for leaders --------------------------------------------------

const LEADERS = "/setup/leaders";
const board = (page: Page) =>
  page.getByRole("combobox", { name: /^Executive board/ });
const chosenPositions = () =>
  settingRows(["treasurerPositionId", "presidentPositionId"]);

test("Confirm the setup step for leaders keeps the picks and says why when the admin role was taken away, with focus on why", async ({
  context,
  page,
}) => {
  const admin = await makeAdminMember();
  undo.push(admin.release);
  await context.clearCookies();
  await signIn(context, admin.email);
  const { chief } = await openPositions(page, LEADERS);
  await expect(board(page)).not.toHaveValue("");
  await select(page, "President").selectOption(chief.id);
  const before = await chosenPositions();
  await sql(
    "delete from admins where member_id = (select id from members where email = $1)",
    [admin.email],
  );
  await pressRenewing(page, save(page, "Save"));

  await expectWhyAtTop(page, NO_PERMISSION, board(page));
  await expect(picked(page, "President")).toHaveText(new RegExp(chief.name));
  expect(await chosenPositions()).toEqual(before);
});

// ---- Something a save points to was deleted ---------------------------------------

const STALE =
  "This has changed since you opened it. Reload the page to see it.";

for (const [form, path, submit] of [
  ["Treasurer and President", POSITIONS, "Save changes"],
  ["the setup step for leaders", LEADERS, "Save"],
] as const) {
  test(`Confirm ${form}, with the chosen position deleted meanwhile, keeps the picks and says to reload, with focus on why`, async ({
    page,
  }) => {
    const { purser, chief } = await openPositions(page, path);
    await select(page, "President").selectOption(chief.id);
    const before = await chosenPositions();
    await sql("update positions set deleted_at = now() where id = $1", [
      chief.id,
    ]);
    await pressRenewing(page, save(page, submit).first());

    // It may first ask who starts and stops seeing every budget.
    const why = flash(page, STALE);
    await expect(why.or(ask(page)).first()).toBeVisible();
    if (await ask(page).isVisible()) {
      await click(ask(page).getByRole("button", { name: "Save changes" }));
    }
    await expect(ask(page)).toHaveCount(0);
    await expect(why).toBeFocused();
    await expect(why).toBeInViewport();
    await expect(page.getByText(FAILED)).toHaveCount(0);
    await expect(picked(page, "President")).toHaveText(new RegExp(chief.name));
    await expect(picked(page, "Treasurer")).toHaveText(new RegExp(purser.name));
    expect(await chosenPositions()).toEqual(before);
  });
}

test("Confirm Treasurer and President whose saved Treasurer was deleted meanwhile say only to reload, not that saving replaces theirs, and save with a live Treasurer", async ({
  page,
}) => {
  const { purser, chief } = await openPositions(page);
  await select(page, "President").selectOption(chief.id);
  await sql("update positions set deleted_at = now() where id = $1", [
    purser.id,
  ]);
  // A save that goes through may first ask who starts and stops seeing every
  // budget.
  const agreeOr = async (outcome: Locator) => {
    await expect(outcome.or(ask(page)).first()).toBeVisible();
    if (await ask(page).isVisible()) {
      await click(ask(page).getByRole("button", { name: "Save changes" }));
    }
    await expect(ask(page)).toHaveCount(0);
    await expect(outcome).toBeVisible();
  };
  await pressRenewing(page, save(page).first());
  // Refused straight away: no question about budgets comes first.
  await expect(flash(page, STALE)).toBeVisible();
  await expect(ask(page)).toHaveCount(0);

  // Saving these picks would be refused again, so nothing offers it.
  await expect(replacesWarning(page)).toHaveCount(0);
  await expect(loadLatest(page)).toHaveCount(0);
  await expect(picked(page, "Treasurer")).toHaveText(new RegExp(purser.name));
  await expect(picked(page, "President")).toHaveText(new RegExp(chief.name));

  await select(page, "Treasurer").selectOption(chief.id);
  await click(save(page).first());
  await agreeOr(savedToast(page));
  expect(await chosenPositions()).toEqual([
    { name: "presidentPositionId", value: chief.id },
    { name: "treasurerPositionId", value: chief.id },
  ]);
});

test("Confirm a graduation order with account types deleted meanwhile keeps what was chosen and names them, with focus on why", async ({
  page,
}) => {
  const { first, second, third } = await openOrder(page);
  await addToOrder(page, third.name);
  const chosen = [first.name, second.name, third.name];
  const remove = (id: string) =>
    sql("update account_types set deleted_at = now() where id = $1", [id]);
  const refused = async (why: string) => {
    await expectWhyAtTop(page, why, button(page, "Add an account type"));
    expect(await listed(page)).toEqual(chosen);
  };
  await remove(third.id);
  await pressRenewing(page, save(page));
  await refused(
    `${third.name} was removed. Take it out of the order, then save again.`,
  );

  await remove(second.id);
  await click(save(page));
  await refused(
    `${second.name} and ${third.name} were removed. Take them out of the order, then save again.`,
  );
  expect(
    await sql(
      "select id from account_types where graduation_place is not null order by graduation_place",
    ),
  ).toEqual([{ id: first.id }, { id: second.id }]);
});

// ---- A field that's wrong, and a real failure -------------------------------------

test("Confirm a new logo whose upload never arrived says to upload it again at the logo, with focus there, and keeps what was typed", async ({
  page,
}) => {
  // Storage says yes and keeps nothing.
  let puts = 0;
  await page.route(`http://localhost:${R2_PORT}/**`, async (route) => {
    const method = route.request().method();
    if (method !== "PUT" && method !== "OPTIONS") return route.continue();
    if (method === "PUT") puts += 1;
    await route.fulfill({
      status: 200,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "PUT",
        "access-control-allow-headers": "*",
      },
    });
  });
  const form = await fillGeneral(page);
  const before = await form.stored();
  await page.getByLabel("Logo file").setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: solidPng(600, 600),
  });
  await expect.poll(() => puts).toBe(1);
  await expect(page.getByText("Your chapter's logo")).toBeVisible();
  await pressRenewing(page, form.submit);

  const logo = page.getByRole("group", { name: "Logo", exact: true });
  await expect(
    logo.getByText("The logo didn't upload correctly. Upload it again."),
  ).toBeVisible();
  await expect
    .poll(() => logo.evaluate((el) => el.contains(document.activeElement)))
    .toBe(true);
  await expect(page.getByText(FAILED)).toHaveCount(0);
  await form.expectKept();
  expect(await form.stored()).toEqual(before);
});

test("Confirm a save that really fails still says to try again, and keeps what was typed", async ({
  page,
}) => {
  const form = await fillMoney(page);
  const before = await form.stored();
  await page.route("**/settings/chapter/money", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 500, contentType: "text/plain", body: "" })
      : route.continue(),
  );
  await click(form.submit);

  await expect(page.getByText(FAILED)).toBeVisible();
  await form.expectKept();
  expect(await form.stored()).toEqual(before);
});
