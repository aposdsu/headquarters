import type { Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { recordPayment } from "../../server/actions/dues.ts";
import { getDb } from "../../server/db/index.ts";
import {
  accountTypes,
  announcements,
  calendarAudiences,
  calendars,
  grants,
  members,
  requirementTargets,
  requirementTerms,
  requirements,
  roles,
} from "../../server/db/schema.ts";
import { seedTerms } from "../../server/db/seed.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  THIS_TERM,
  arrangeDues,
  makeMember,
  makeNamedType,
  makeTreasurer,
  tag,
} from "./dues-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { enlarge } from "./large-text-helpers";
import {
  expectAddOnHeadingLine,
  expectAddUnderBox,
  expectBoxTitledOnce,
} from "./settings-box-helpers";
import { back } from "./discard-helpers";
import { sidewaysScroll } from "./layout-helpers";
import { makeAccountType } from "./roster-helpers";
import { REFUSED_OR_NOT_FOUND } from "./refused-page";

// Account types, screens. What the actions do (create, edit, move, delete,
// loops, the member count, permissions) is in account-types.test.ts
// (Vitest); here the screens show it.
//
// SHARED STATE: every spec runs in parallel, at phone and desktop width,
// against one seeded database. The seeded types (Potential New Member, Active,
// Associate, Alumni) are only looked at and refused: nothing here renames,
// moves or deletes one. Tests that save make types, members and whatever
// belongs to them with names of their own.
//
// Assumed on the screens, because no wording is approved for them: each row's "…"
// button is named "More for <type>" (as the Menu group's "More for Discord");
// the "…" menu items are menu items named "Edit", "Move up", "Move down" and
// "Delete…"; the refusal and the confirmation are dialogs.
//
// Manual checks: the "See them in Members" link in the delete refusal; the
// roster's tabs following this order (no roster yet); the visual match to the
// design file.

needsDatabase();

const LIST = "/settings/chapter/account-types";
const NEW = `${LIST}/new`;
// The seed's Potential New Member and Active (server/db/seed.ts, fixedId(2, n)).
const PNM_ID = "00000002-0000-4000-8000-000000000001";
const ACTIVE_ID = "00000002-0000-4000-8000-000000000002";

const main = (page: Page) => page.getByRole("main");
// Exact, because other tests' types stay in the list.
const more = (page: Page, name: string) =>
  page.getByRole("button", { name: `More for ${name}`, exact: true });

async function expectNoAccess(page: Page, path: string) {
  const res = await page.goto(path);
  const text = (await page.locator("body").innerText()).toLowerCase();
  const refused =
    [403, 404].includes(res?.status() ?? 0) || REFUSED_OR_NOT_FOUND.test(text);
  expect(refused, `${path} refuses this member`).toBe(true);
  await expect(page.getByLabel("Name", { exact: true })).toHaveCount(0);
}

/** A name of this test's own, so parallel tests and reruns never meet. */
const own = (testInfo: { project: { name: string } }, what: string) =>
  `E2E ${what} ${testInfo.project.name} ${Date.now().toString(36)}`;

/**
 * A type's own row (a list item on phones), found by its button: other specs
 * make types whose names start like the seeded ones, or build on them.
 */
const rowOf = (page: Page, name: string) =>
  main(page)
    .getByRole(isPhone(page) ? "listitem" : "row")
    .filter({ has: more(page, name) });

async function fillForm(page: Page, name: string, plural: string) {
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Name for more than one").fill(plural);
}

async function createType(
  page: Page,
  name: string,
  plural: string,
  buildsOn?: string,
) {
  await page.goto(NEW);
  await fillForm(page, name, plural);
  if (buildsOn) await page.getByLabel("Builds on").selectOption(buildsOn);
  await click(page.getByRole("button", { name: "Create account type" }));
  await expect(page).toHaveURL(new RegExp(`${LIST}$`), { timeout: 15_000 });
  await expect(
    main(page)
      .getByText(name, { exact: true })
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
}

/** Deletes a type from its row's "…" menu, through the confirmation. */
async function deleteFromList(page: Page, name: string) {
  await page.goto(LIST);
  await click(more(page, name));
  await click(page.getByRole("menuitem", { name: "Delete…" }));
  const dialog = page.getByRole("dialog", { name: `Delete ${name}?` });
  await expect(dialog).toBeVisible();
  await click(dialog.getByRole("button", { name: "Delete account type" }));
  await expect(dialog).toBeHidden();
  await expect(main(page).getByText(name, { exact: true })).toHaveCount(0);
}

test("Confirm Settings lists an Account types group, with the type names as its summary, for a member who can change chapter settings", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/settings");
  const group = main(page)
    .getByRole("link", { name: /^Account types/ })
    .first();
  await expect(group).toBeVisible();
  if (isPhone(page)) {
    // Phones list each group with its summary line.
    await expect(group).toContainText(/Potential New Member, Active/);
  }
  await shot(page, testInfo, "settings-account-types-group");
  await click(group);
  await expect(page).toHaveURL(new RegExp(`${LIST}$`), { timeout: 15_000 });
});

test("Confirm a member without the permission is shown no Account types group and gets no access to its addresses", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec); // exec board: no Change chapter settings
  await page.goto("/settings");
  await expect(
    main(page).getByRole("link", { name: /^Account types/ }),
  ).toHaveCount(0);
  for (const path of [LIST, NEW, `${LIST}/${ACTIVE_ID}`]) {
    await expectNoAccess(page, path);
  }
});

test("Confirm a member with no grants gets no access to the account type addresses", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  for (const path of [LIST, NEW, `${LIST}/${ACTIVE_ID}`]) {
    await expectNoAccess(page, path);
  }
});

test("Confirm Account types has no graduation order section or column", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  await page.goto(LIST);
  await expect(more(page, "Active")).toBeVisible();
  await expect(main(page).getByText(/graduat/i)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Add an account type" }),
  ).toHaveCount(0);
});

test("Confirm the list shows each account type with what it builds on and its members this term, and a New account type link", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(LIST);
  const m = main(page);
  await expect(
    page.getByRole("heading", { name: "Account types" }).first(),
  ).toBeVisible();
  for (const name of [
    "Potential New Member",
    "Active",
    "Associate",
    "Alumni",
  ]) {
    await expect(
      m.getByText(name, { exact: true }).filter({ visible: true }).first(),
      name,
    ).toBeVisible();
    await expect(more(page, name), name).toBeVisible();
  }
  if (isPhone(page)) {
    await expect(rowOf(page, "Active")).toContainText(
      /Builds on Potential New Member · \d+ members? this term/,
    );
  } else {
    await expect(
      m.getByRole("columnheader", { name: "Builds on" }),
    ).toBeVisible();
    await expect(
      m.getByRole("columnheader", { name: "Members this term" }),
    ).toBeVisible();
    await expect(rowOf(page, "Active")).toContainText("Potential New Member");
  }
  await expect(
    m.getByRole("link", { name: "New account type" }).first(),
  ).toBeVisible();
  await shot(page, testInfo, "account-types-list");
  // The final axe scan counts a row half under the sticky app bar as too small.
  await page.evaluate(() => window.scrollTo(0, 0));
});

test("Confirm Account types is titled once and its box keeps the name, with New account type on the group's heading line on tablet and desktop and under the box on a phone or with large text", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(LIST);
  const box = await expectBoxTitledOnce(page, "Account types");
  if (isPhone(page)) {
    await expectAddUnderBox(page, box, "Account types", "New account type");
    await shot(page, testInfo, "account-types-titled-once");
    return;
  }
  await expectAddOnHeadingLine(page, box, "Account types", "New account type");
  await shot(page, testInfo, "account-types-titled-once");
  await page.setViewportSize({ width: 768, height: 1024 });
  await expectAddOnHeadingLine(page, box, "Account types", "New account type");
  // Twice the text size leaves no room for the settings menu, and with it
  // goes the group's heading line.
  await enlarge(page, "page");
  await expectAddUnderBox(page, box, "Account types", "New account type");
  await shot(page, testInfo, "account-types-large-text");
});

test("Confirm a row's menu offers Edit, Move up, Move down and Delete…, and Edit opens the type's form", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(LIST);
  await click(more(page, "Active"));
  for (const item of ["Edit", "Move up", "Move down", "Delete…"]) {
    await expect(
      page.getByRole("menuitem", { name: item }),
      item,
    ).toBeVisible();
  }
  await shot(page, testInfo, "account-types-row-menu");
  await click(page.getByRole("menuitem", { name: "Edit" }));
  await expect(page).toHaveURL(new RegExp(`${LIST}/${ACTIVE_ID}$`), {
    timeout: 15_000,
  });
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Active");
});

test("Confirm the form has Name, Name for more than one and Builds on starting with Nothing, with the chain of types it builds on", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(LIST);
  await click(
    main(page).getByRole("link", { name: "New account type" }).first(),
  );
  await expect(page).toHaveURL(new RegExp(`${NEW}$`));

  await expect(page.getByLabel("Name", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Name for more than one")).toBeVisible();
  await expect(page.getByText("For the roster's tabs.")).toBeVisible();
  const builds = page.getByLabel("Builds on");
  await expect(builds).toBeVisible();
  await expect(builds.locator("option").first()).toHaveText("Nothing");
  await expect(
    page.getByText(
      "Gets everything the type it builds on has. You can change an amount for this type, but nothing can be taken away.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create account type" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("link", { name: "Cancel" })
      .or(page.getByRole("button", { name: "Cancel" })),
  ).toBeVisible();
  await expect(page.getByText(/^Also gets /)).toHaveCount(0);

  // Active builds on Potential New Member, so building on Active also gets both.
  await builds.selectOption("Active");
  await expect(
    page.getByText(
      "Also gets everything set for Active and Potential New Member: their roles, required amounts, dues amounts, and what's meant for them, like announcements, tasks, events and calendars.",
    ),
  ).toBeVisible();
  await shot(page, testInfo, "account-types-form");
  // A chain of one type reads in the singular.
  await builds.selectOption("Potential New Member");
  await expect(
    page.getByText(
      "Also gets everything set for Potential New Member: its roles, required amounts, dues amounts, and what's meant for it, like announcements, tasks, events and calendars.",
    ),
  ).toBeVisible();
  await builds.selectOption("Nothing");
  await expect(page.getByText(/^Also gets /)).toHaveCount(0);
});

test("Confirm the form refuses a name that's already an account type, and saves nothing", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(NEW);
  await fillForm(page, "Active", "Actives again");
  await click(page.getByRole("button", { name: "Create account type" }));
  await expect(
    page.getByText("There's already an account type called Active."),
  ).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${NEW}$`));
  await shot(page, testInfo, "account-types-name-taken");
  await page.goto(LIST);
  await expect(main(page).getByText("Actives again")).toHaveCount(0);
});

test("Confirm the form refuses a loop with the screen's message and the type is unchanged, and a choice that would loop lists nothing the type also gets", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  // Active builds on Potential New Member, so Potential New Member can't build on Active.
  await page.goto(`${LIST}/${PNM_ID}`);
  const builds = page.getByLabel("Builds on");
  const alsoGets = page.getByText(/^Also gets /);
  // A choice that isn't a loop says what comes with it.
  await builds.selectOption("Alumni");
  await expect(
    page.getByText(
      "Also gets everything set for Alumni: its roles, required amounts, dues amounts, and what's meant for it, like announcements, tasks, events and calendars.",
    ),
  ).toBeVisible();
  await builds.selectOption("Active");
  await expect(alsoGets).toHaveCount(0);
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(
    page.getByText(
      "Active builds on Potential New Member already, so Potential New Member can't build on Active. Choose another type.",
    ),
  ).toBeVisible({ timeout: 15_000 });
  await expect(alsoGets).toHaveCount(0);
  await shot(page, testInfo, "account-types-loop");
  await page.goto(`${LIST}/${PNM_ID}`);
  await expect(
    page.getByLabel("Builds on").locator("option:checked"),
  ).toHaveText("Nothing");
});

test("Confirm deleting a type members have this term is refused, with how many have it and a Close button", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(LIST);
  await click(more(page, "Active"));
  await click(page.getByRole("menuitem", { name: "Delete…" }));
  const dialog = page.getByRole("dialog", { name: "Active can't be deleted" });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByText(
      /^\d+ members? (have|has) it this term\. Give them another status first\.$/,
    ),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Delete account type" }),
  ).toHaveCount(0);
  await shot(page, testInfo, "account-types-delete-refused");
  await click(dialog.getByRole("button", { name: "Close" }).last());
  await expect(dialog).toBeHidden();
  await expect(
    main(page)
      .getByText("Active", { exact: true })
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await expect(more(page, "Active")).toBeVisible();
});

test("Confirm deleting a type nobody has this term asks first, and Cancel keeps it", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(LIST);
  await click(more(page, "Associate"));
  await click(page.getByRole("menuitem", { name: "Delete…" }));
  const dialog = page.getByRole("dialog", { name: "Delete Associate?" });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByText(
      "Members who had it in past terms keep it in those terms' records.",
    ),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Delete account type" }),
  ).toBeVisible();
  await shot(page, testInfo, "account-types-delete-confirm");
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expect(dialog).toBeHidden();
  await expect(
    main(page)
      .getByText("Associate", { exact: true })
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await expect(more(page, "Associate")).toBeVisible();
});

test("Confirm a new account type can be created, shows in the list with what it builds on, and can be deleted from its form", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const name = own(testInfo, "Type");
  await createType(page, name, `${name}s`, "Active");

  // In the list, with what it builds on.
  if (isPhone(page)) {
    await expect(rowOf(page, name)).toContainText(
      /Builds on Active · 0 members this term/,
    );
  } else {
    await expect(
      main(page).getByRole("row", { name: new RegExp(name) }),
    ).toContainText("Active");
  }

  // Back finds the form empty, and saving it makes a second type.
  if (!isPhone(page)) {
    const second = own(testInfo, "Second");
    await back(page);
    await expect(page).toHaveURL(new RegExp(`${NEW}$`));
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue("");
    await expect(page.getByLabel("Name for more than one")).toHaveValue("");
    await fillForm(page, second, `${second}s`);
    await click(page.getByRole("button", { name: "Create account type" }));
    await expect(page).toHaveURL(new RegExp(`${LIST}$`), { timeout: 15_000 });
    const saved = await getDb()
      .select({ name: accountTypes.name })
      .from(accountTypes)
      .where(inArray(accountTypes.name, [name, second]));
    expect(saved.map((t) => t.name).sort()).toEqual([second, name].sort());
    await getDb().delete(accountTypes).where(eq(accountTypes.name, second));
  }

  // Its form, from its link, holds what was saved.
  // On phones the row is one link, named by its name and its meta line.
  await main(page)
    .getByRole("link", { name: new RegExp(`^${name}(?!\\w)`) })
    .first()
    .click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(name);
  await expect(page.getByLabel("Name for more than one")).toHaveValue(
    `${name}s`,
  );
  await expect(
    page.getByLabel("Builds on").locator("option:checked"),
  ).toHaveText("Active");
  await expect(
    page.getByRole("button", { name: "Save changes" }),
  ).toBeVisible();
  await shot(page, testInfo, "account-types-edit-form");

  // Deleting it from its form: nobody has it, so it asks, then goes.
  await click(page.getByRole("button", { name: "Delete account type…" }));
  const dialog = page.getByRole("dialog", { name: `Delete ${name}?` });
  await expect(dialog).toBeVisible();
  await click(dialog.getByRole("button", { name: "Delete account type" }));
  await expect(page).toHaveURL(new RegExp(`${LIST}$`), { timeout: 15_000 });
  // Pages left a moment ago stay in the document, hidden.
  await expect(
    main(page).getByText(name, { exact: true }).filter({ visible: true }),
  ).toHaveCount(0);
});

test("Confirm a type another type builds on can't be deleted until that is changed, and Move up and Move down reorder the list", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const base = own(testInfo, "Base");
  const top = own(testInfo, "Top");
  await createType(page, base, `${base}s`);
  await createType(page, top, `${top}s`, base);

  // Refused: Top builds on Base.
  await click(more(page, base));
  await click(page.getByRole("menuitem", { name: "Delete…" }));
  const refusal = page.getByRole("dialog", {
    name: `${base} can't be deleted`,
  });
  await expect(refusal).toBeVisible();
  await expect(
    refusal.getByText(`${top} builds on ${base}. Change ${top} first.`),
  ).toBeVisible();
  await click(refusal.getByRole("button", { name: "Close" }).last());
  await expect(refusal).toBeHidden();

  // Moving: Top is last, Base above it. Move Top up and it's first of the two.
  // A row's "…" button is in the row once (the name also shows in the row
  // of a type that builds on it), so it tells the order.
  // The list redraws after a move and after a load, so the order is polled: a
  // position read once can be the old one, or none while a row is redrawn.
  const y = async (n: string) =>
    (await more(page, n).filter({ visible: true }).first().boundingBox())?.y ??
    NaN;
  const expectAbove = (upper: string, lower: string) =>
    expect
      .poll(async () => (await y(upper)) < (await y(lower)), {
        message: `${upper} is above ${lower}`,
      })
      .toBe(true);
  await expectAbove(base, top);
  await click(more(page, top));
  await click(page.getByRole("menuitem", { name: "Move up" }));
  await expectAbove(top, base);
  await page.goto(LIST);
  await expectAbove(top, base);

  // Clean up: Top first, then Base.
  await deleteFromList(page, top);
  await deleteFromList(page, base);
  await page.evaluate(() => window.scrollTo(0, 0));
});

test("Confirm the list, the new form and a type's form pass the accessibility check", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  // Every page.goto is scanned with axe (tests/support/test.ts), at phone and
  // desktop width.
  for (const path of [LIST, NEW, `${LIST}/${ACTIVE_ID}`, `${LIST}/${PNM_ID}`]) {
    await page.goto(path);
    await expect(page.getByRole("heading").first()).toBeVisible();
  }
  // And with a row's menu and the refusal dialog open (scanned at the end).
  await page.goto(LIST);
  await click(more(page, "Active"));
  await click(page.getByRole("menuitem", { name: "Delete…" }));
  await expect(
    page.getByRole("dialog", { name: "Active can't be deleted" }),
  ).toBeVisible();
});

// ---- changing what a saved type builds on ----------------------------------

// The types and members these tests leave behind are named so that no search
// for a seeded type or person, such as "Associate" or "Nguyen", also finds them.

/**
 * A type of this test's own that builds on one of its own, with another to
 * change to. The two it can build on have this term's dues when given.
 */
async function movingType(duesAmounts?: { from: string; to: string }) {
  const t = tag();
  const from = await makeNamedType(`Zqbase ${t}`, `Zqbases ${t}`);
  const to = await makeNamedType(`Zqtarget ${t}`, `Zqtargets ${t}`);
  const type = await makeNamedType(`Zqmover ${t}`, `Zqmovers ${t}`, from.id);
  const treasurer = await makeTreasurer(`Zqpayee${t}`);
  if (duesAmounts) {
    await arrangeDues(treasurer, from.id, duesAmounts.from);
    await arrangeDues(treasurer, to.id, duesAmounts.to);
  }
  return { t, from, to, type, treasurer };
}

async function seededAdminId() {
  const [row] = await getDb()
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, SEEDED.admin));
  return row!.id;
}

async function buildsOnOf(id: string) {
  const [row] = await getDb()
    .select({ buildsOnId: accountTypes.buildsOnId })
    .from(accountTypes)
    .where(eq(accountTypes.id, id));
  return row!.buildsOnId;
}

/** Chooses what the type builds on in its form and presses the form's save. */
async function changeBuildsOn(page: Page, typeId: string, to: string) {
  await page.goto(`${LIST}/${typeId}`);
  await page.getByLabel("Builds on").selectOption(to);
  await click(page.getByRole("button", { name: "Save changes" }));
}

/** A member of the type who has paid this much toward this term's dues. */
async function paidMember(
  treasurer: { id: string },
  typeId: string,
  lastName: string,
  amount: string,
) {
  const member = await makeMember({ firstName: "Zed", lastName, typeId });
  const yesterday = new Date(Date.now() - 86_400_000)
    .toISOString()
    .slice(0, 10);
  const r = await recordPayment(
    getDb(),
    { memberId: treasurer.id },
    {
      memberId: member.id,
      charge: { kind: "dues", termId: THIS_TERM },
      amount,
      paidOn: yesterday,
    },
  );
  if (!r.ok) throw new Error(`Recording failed: ${JSON.stringify(r)}`);
}

test("Confirm changing what a type with members builds on lists what changes for them, and nothing is saved until Save changes in the dialog", async ({
  context,
  page,
}, testInfo) => {
  const db = getDb();
  const { t, from, to, type } = await movingType({ from: "120", to: "85" });
  for (const n of [1, 2, 3]) {
    await makeMember({ lastName: `Zqheld${n}${t}`, typeId: type.id });
  }

  const [service] = await db
    .insert(requirements)
    .values({ name: `Service ${t}`, kind: "hours", color: "blue" })
    .returning({ id: requirements.id });
  await db
    .insert(requirementTerms)
    .values({ requirementId: service!.id, termId: THIS_TERM });
  await db.insert(requirementTargets).values(
    [
      { accountTypeId: from.id, amount: 600 },
      { accountTypeId: to.id, amount: 900 },
    ].map((a) => ({ ...a, requirementId: service!.id, termId: THIS_TERM })),
  );
  const made = await db
    .insert(roles)
    .values([{ name: `Lost ${t}` }, { name: `Gained ${t}` }])
    .returning({ id: roles.id, name: roles.name });
  await db.insert(grants).values(
    made.map((r) => ({
      roleId: r.id,
      termId: THIS_TERM,
      accountTypeId: r.name.startsWith("Lost") ? from.id : to.id,
    })),
  );
  const postedBy = await seededAdminId();
  const news = await db
    .insert(announcements)
    .values(
      [from, to].map((picked) => ({
        postedBy,
        text: `News ${picked.name}`,
        audience: {
          kind: "account-types" as const,
          accountTypeIds: [picked.id],
        },
        postedAt: new Date(),
      })),
    )
    .returning({ id: announcements.id });
  const chapterCalendars = await db
    .insert(calendars)
    .values(
      ["First", "Second"].map((n) => ({ name: `${n} ${t}`, color: "blue" })),
    )
    .returning({ id: calendars.id });
  await db
    .insert(calendarAudiences)
    .values(
      chapterCalendars.map((c) => ({ calendarId: c.id, accountTypeId: to.id })),
    );

  try {
    await signIn(context, SEEDED.admin);
    await changeBuildsOn(page, type.id, to.name);

    const dialog = page.getByRole("dialog", {
      name: `Change what ${type.name} builds on?`,
    });
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect(dialog).toContainText(
      `Its 3 members get what ${to.name} has instead of what ${from.name} has. Amounts set for ${type.name} itself stay.`,
    );
    await expect(dialog).toContainText(
      new RegExp(`Required amounts:?\\s*Service ${t} 10h → 15h`),
    );
    await expect(dialog).toContainText(/Dues:?\s*\$120\.00 → \$85\.00/);
    await expect(dialog).toContainText(/Roles:?\s*1 added, 1 no longer given/);
    await expect(dialog).toContainText(
      /What.s meant for them:?\s*2 announcements, 2 calendars/,
    );
    await expect(dialog).not.toContainText("paid");
    await shot(page, testInfo, "account-types-builds-on-confirm");

    await click(dialog.getByRole("button", { name: "Cancel" }));
    await expect(dialog).toBeHidden();
    expect(await buildsOnOf(type.id)).toBe(from.id);

    await click(page.getByRole("button", { name: "Save changes" }));
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    expect(await buildsOnOf(type.id)).toBe(from.id);
    await click(dialog.getByRole("button", { name: "Save changes" }));
    await expect(page).toHaveURL(new RegExp(`${LIST}$`), { timeout: 15_000 });
    expect(await buildsOnOf(type.id)).toBe(to.id);
  } finally {
    // These show up outside this type, so they don't stay in the database.
    await db.delete(calendars).where(
      inArray(
        calendars.id,
        chapterCalendars.map((c) => c.id),
      ),
    );
    await db.delete(announcements).where(
      inArray(
        announcements.id,
        news.map((a) => a.id),
      ),
    );
    await db.delete(roles).where(
      inArray(
        roles.id,
        made.map((r) => r.id),
      ),
    );
    await db.delete(requirements).where(eq(requirements.id, service!.id));
  }
});

test("Confirm the confirmation says when a member has paid more dues than they'll owe, and still saves", async ({
  context,
  page,
}, testInfo) => {
  const { t, to, type, treasurer } = await movingType({
    from: "120",
    to: "85",
  });
  await paidMember(treasurer, type.id, `Zqover${t}`, "120.00");

  await signIn(context, SEEDED.admin);
  await changeBuildsOn(page, type.id, to.name);
  const dialog = page.getByRole("dialog", {
    name: `Change what ${type.name} builds on?`,
  });
  await expect(dialog).toContainText(
    `Zed Zqover${t} has paid $120.00 toward ${seedTerms.fall2026.name} dues, $35.00 more than they'll owe. It still saves, and their dues show as paid in full. The Treasurer can give back the $35.00 outside the app and change the payment to match.`,
    { timeout: 15_000 },
  );
  await shot(page, testInfo, "account-types-builds-on-overpaid");
  await click(dialog.getByRole("button", { name: "Save changes" }));
  await expect(page).toHaveURL(new RegExp(`${LIST}$`), { timeout: 15_000 });
  expect(await buildsOnOf(type.id)).toBe(to.id);
});

test("Confirm the confirmation sums up several members who have paid more dues than they'll owe", async ({
  context,
  page,
}, testInfo) => {
  const { t, to, type, treasurer } = await movingType({
    from: "120",
    to: "85",
  });
  await paidMember(treasurer, type.id, `Zqmost${t}`, "120.00");
  await paidMember(treasurer, type.id, `Zqless${t}`, "100.00");

  await signIn(context, SEEDED.admin);
  await changeBuildsOn(page, type.id, to.name);
  const dialog = page.getByRole("dialog", {
    name: `Change what ${type.name} builds on?`,
  });
  // The type's name for more than one, in whatever case the sentence gives it.
  await expect(dialog).toContainText(
    new RegExp(
      `2 ${type.plural} have paid more toward ${seedTerms.fall2026.name} dues than they.ll owe, up to \\$35\\.00 more\\. It still saves, and their dues show as paid in full\\. The Treasurer can give back the difference outside the app and change those payments to match\\.`,
      "i",
    ),
    { timeout: 15_000 },
  );
  await shot(page, testInfo, "account-types-builds-on-overpaid-several");
});

test("Confirm a type nobody has this term, a new type, and a change that leaves Builds on alone all save without asking", async ({
  context,
  page,
}, testInfo) => {
  const { t, from, to, type } = await movingType();
  await signIn(context, SEEDED.admin);

  // Nobody has it.
  await changeBuildsOn(page, type.id, to.name);
  await expect(page).toHaveURL(new RegExp(`${LIST}$`), { timeout: 15_000 });
  expect(await buildsOnOf(type.id)).toBe(to.id);

  // A new type that builds on another.
  await createType(page, `Zqfresh ${t}`, `Zqfreshes ${t}`, from.name);

  // Members have it, but only its name changes.
  await makeMember({ lastName: `Zqkept${t}`, typeId: type.id });
  await page.goto(`${LIST}/${type.id}`);
  await page.getByLabel("Name", { exact: true }).fill(`Zqrenamed ${t}`);
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(page).toHaveURL(new RegExp(`${LIST}$`), { timeout: 15_000 });
  await shot(page, testInfo, "account-types-saved-without-asking");
});

test("Confirm a tablet's account types table scrolls inside its box, never the whole page", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own width");
  const name = `Featherstonehaughvanderbiltworthington ${Date.now().toString(36)}`;
  const type = await makeAccountType(name);
  try {
    await signIn(context, SEEDED.admin);
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto(LIST);
    await expect(main(page).getByRole("table")).toContainText(name);
    expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
    await shot(page, testInfo, "tablet-account-types");
  } finally {
    await getDb().delete(accountTypes).where(eq(accountTypes.id, type.id));
  }
});
