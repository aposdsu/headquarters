import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { sidewaysScroll } from "./layout-helpers";
import { eq } from "drizzle-orm";
import { makeAccountType } from "./roster-helpers";
import { getDb } from "../../server/db/index.ts";
import { accountTypes } from "../../server/db/schema.ts";

// Account types, screens. What the actions do (create, edit, move, delete,
// loops, the member count, permissions) is in account-types.test.ts
// (Vitest); here the screens show it.
//
// SHARED STATE: every spec runs in parallel, at phone and desktop width,
// against one seeded database. The seeded types (Potential New Member, Active,
// Associate, Alumni) are only looked at and refused: nothing here renames,
// moves or deletes one. The two tests that save create types with a name of
// their own (per project and run) and delete them again.
//
// Assumed on the screens, because no wording is approved for them: each row's "…"
// button is named "More for <type>" (as the Menu group's "More for Discord");
// the "…" menu items are menu items named "Edit", "Move up", "Move down" and
// "Delete…"; the refusal and the confirmation are dialogs.
//
// Manual checks: the "See them on the roster" link in the delete refusal; the
// roster's tabs following this order (no roster yet); the visual match to the
// design file.

needsDatabase();

const LIST = "/settings/chapter/account-types";
const NEW = `${LIST}/new`;
// The seed's Potential New Member and Active (server/db/seed.ts, fixedId(2, n)).
const PNM_ID = "00000002-0000-4000-8000-000000000001";
const ACTIVE_ID = "00000002-0000-4000-8000-000000000002";

const main = (page: Page) => page.getByRole("main");
const more = (page: Page, name: string) =>
  page.getByRole("button", { name: `More for ${name}` });

async function expectNoAccess(page: Page, path: string) {
  const res = await page.goto(path);
  const text = (await page.locator("body").innerText()).toLowerCase();
  const refused =
    [403, 404].includes(res?.status() ?? 0) ||
    /not found|don.t have permission|no permission/.test(text);
  expect(refused, `${path} refuses this member`).toBe(true);
  await expect(page.getByLabel("Name", { exact: true })).toHaveCount(0);
}

/** A name of this test's own, so parallel tests and reruns never meet. */
const own = (testInfo: { project: { name: string } }, what: string) =>
  `E2E ${what} ${testInfo.project.name} ${Date.now().toString(36)}`;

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
  }
  if (isPhone(page)) {
    await expect(
      m.getByText(/Builds on Potential New Member · \d+ members? this term/),
    ).toBeVisible();
  } else {
    await expect(
      m.getByRole("columnheader", { name: "Builds on" }),
    ).toBeVisible();
    await expect(
      m.getByRole("columnheader", { name: "Members this term" }),
    ).toBeVisible();
    await expect(m.getByRole("row", { name: /Active/ }).first()).toContainText(
      "Potential New Member",
    );
  }
  await expect(
    m.getByRole("link", { name: "New account type" }).first(),
  ).toBeVisible();
  await shot(page, testInfo, "account-types-list");
  // The final axe scan counts a row half under the sticky app bar as too small.
  await page.evaluate(() => window.scrollTo(0, 0));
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
      "Members of this type also get every role given to the type it builds on.",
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
  await expect(page.getByText(/^Also gets roles given to/)).toHaveCount(0);

  // Active builds on Potential New Member, so building on Active also gets both.
  await builds.selectOption("Active");
  await expect(
    page.getByText("Also gets roles given to Active and Potential New Member."),
  ).toBeVisible();
  await shot(page, testInfo, "account-types-form");
  await builds.selectOption("Nothing");
  await expect(page.getByText(/^Also gets roles given to/)).toHaveCount(0);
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

test("Confirm the form refuses a loop with the screen's message, and the type is unchanged", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  // Active builds on Potential New Member, so Potential New Member can't build on Active.
  await page.goto(`${LIST}/${PNM_ID}`);
  await page.getByLabel("Builds on").selectOption("Active");
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(
    page.getByText(
      "Active builds on Potential New Member already, so Potential New Member can't build on Active. Choose another type.",
    ),
  ).toBeVisible({ timeout: 15_000 });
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
      /^\d+ members? (have|has) it this term\. Give them another account type first\.$/,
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
    await expect(
      main(page).getByText(/Builds on Active · 0 members this term/),
    ).toBeVisible();
  } else {
    await expect(
      main(page).getByRole("row", { name: new RegExp(name) }),
    ).toContainText("Active");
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
  await expect(main(page).getByText(name, { exact: true })).toHaveCount(0);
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
