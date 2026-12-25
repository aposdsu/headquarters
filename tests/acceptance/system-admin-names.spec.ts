import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { admins, systemAdmins, systemGrants } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { makeMember } from "./roster-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  makeSystemAdmin,
  removeSystemAdminRow,
  signInSystemAdmin,
} from "./system-page-helpers";
import { markConfirmed } from "./system-admin-passwords-helpers";
import {
  ASK,
  accountButton,
  answerName,
  giveName,
  initialsOf,
  madeUpLastName,
} from "./system-admin-names-helpers";

// Each system admin has a name of their own: asked for when they set up their
// login (or once, for one from before names), shown in the menu, changed in
// Settings, and listed beside their email on the System admins page. Where it
// is written next to what they changed is in the .alone spec. Each test makes
// its own system admins with fresh emails and removes them.
//
// Assumed from the design: the setup link opens a page headed "Set up your
// account" with "First name", "Last name", "New password" and "Confirm new
// password" and a "Set up account" button; a menu item "Your account" leads to
// a box headed "Your name" with "First name", "Last name" and a "Save name"
// button; a save says "Saved. Your name shows everywhere at once."

needsDatabase();

const PASSWORD = "a-long-made-up-password-for-tests";

const rowFor = (page: Page, text: string) =>
  page
    .getByRole("main")
    .getByRole("listitem")
    .or(page.getByRole("main").getByRole("row"))
    .filter({ hasText: text });

test("Confirm a new system admin chooses their first and last name with their password from the setup link, and the System admins page then lists them by name", async ({
  page,
  context,
}, testInfo) => {
  test.skip(isPhone(page), "A desktop form");
  const me = await makeSystemAdmin();
  const email = `new-${randomUUID().slice(0, 8)}@example.test`;
  const first = "Jamie";
  const last = madeUpLastName();
  const fresh = await context.browser()!.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: page.viewportSize(),
  });
  try {
    await signInSystemAdmin(context, me.email);
    await markConfirmed(me.id);
    await page.goto("/system/system-admins");
    await click(page.getByRole("button", { name: "Add a system admin" }));
    await page.getByRole("dialog").getByLabel("Email").fill(email);
    await click(
      page
        .getByRole("dialog")
        .getByRole("button", { name: "Add system admin" }),
    );
    await expect(page.getByText(email).first()).toBeVisible();
    const link = (await page.locator("body").innerText()).match(
      /https?:\/\/\S+\/system\/set-up\/[\w-]+/,
    )?.[0];
    expect(link, "the setup link is shown as text").toBeTruthy();

    const theirs = await fresh.newPage();
    await theirs.goto(new URL(link!).pathname);
    await expect(
      theirs.getByRole("heading", { name: "Set up your account" }),
    ).toBeVisible();
    await expect(theirs.getByLabel("First name")).toBeVisible();
    await expect(theirs.getByLabel("Last name")).toBeVisible();
    await shot(theirs, testInfo, "set-up-your-account");

    // Without a name the form isn't accepted.
    await theirs.getByLabel("New password", { exact: true }).fill(PASSWORD);
    await theirs.getByLabel("Confirm new password").fill(PASSWORD);
    await click(theirs.getByRole("button", { name: "Set up account" }));
    await expect(
      theirs.getByRole("heading", { name: "Set up your account" }),
    ).toBeVisible();
    await expect(theirs).toHaveURL(/\/system\/set-up\//);

    await theirs.getByLabel("First name").fill(first);
    await theirs.getByLabel("Last name").fill(last);
    await click(theirs.getByRole("button", { name: "Set up account" }));
    await expect(theirs).not.toHaveURL(/\/system\/set-up\//);

    await page.reload();
    // Until they finish two-step sign-in their row is Not set up yet, and shows
    // their name and who added them; the email line comes once they're set up.
    const row = rowFor(page, `${first} ${last}`);
    await expect(row).toContainText("Not set up yet");
    await shot(page, testInfo, "new-system-admin-listed");
  } finally {
    await fresh.close();
    await removeSystemAdminRow(me.id);
    await getDb().delete(systemAdmins).where(eq(systemAdmins.email, email));
  }
});

test("Confirm a system admin from before names is asked for their name once, then sees it in the menu and is not asked again", async ({
  page,
  context,
}, testInfo) => {
  test.skip(isPhone(page), "A desktop form");
  const me = await makeSystemAdmin(undefined, { unnamed: true });
  const first = "Priya";
  const last = madeUpLastName();
  try {
    await signInSystemAdmin(context, me.email);
    await page.goto("/system");
    await expect(page.getByRole("heading", { name: ASK })).toBeVisible();
    await expect(page.getByLabel("First name")).toBeVisible();
    await expect(page.getByLabel("Last name")).toBeVisible();
    await shot(page, testInfo, "whats-your-name");

    // Both names are needed.
    await page.getByLabel("First name").fill(first);
    await click(page.getByRole("button", { name: "Continue" }));
    await expect(page.getByRole("heading", { name: ASK })).toBeVisible();

    await answerName(page, first, last);
    await expect(accountButton(page, `${first} ${last}`)).toBeVisible();

    await page.goto("/system/settings");
    await expect(page.getByRole("heading", { name: ASK })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("heading", { name: ASK })).toHaveCount(0);
    await expect(accountButton(page, `${first} ${last}`)).toBeVisible();
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm the menu shows the system admin's name and initials, and the account menu adds their email and System admin and leads to Your account", async ({
  page,
  context,
}, testInfo) => {
  const first = "Morgan";
  const last = madeUpLastName();
  const full = `${first} ${last}`;
  const me = await makeSystemAdmin(undefined, {
    firstName: first,
    lastName: last,
  });
  try {
    await signInSystemAdmin(context, me.email);
    for (const path of [
      "/system",
      "/system/system-admins",
      "/system/settings",
    ]) {
      await page.goto(path);
      await expect(accountButton(page, full)).toBeVisible();
      await expect(
        page
          .getByText(initialsOf(first, last), { exact: true })
          .filter({ visible: true })
          .first(),
      ).toBeVisible();
    }
    // Nobody's label is the shared "SA" any more.
    await expect(page.getByText("SA", { exact: true })).toHaveCount(0);

    await click(accountButton(page, full));
    const menu = page.getByRole("menu");
    await expect(menu).toContainText(full);
    await expect(menu).toContainText(me.email);
    await expect(menu).toContainText("System admin");
    await expect(
      menu.getByRole("menuitem", { name: "Sign out" }),
    ).toBeVisible();
    await shot(page, testInfo, "account-menu");

    await click(menu.getByRole("menuitem", { name: "Your account" }));
    await expect(
      page.getByText("Your name", { exact: true }).first(),
    ).toBeVisible();
    await expect(page.getByLabel("First name")).toHaveValue(first);
    await expect(page.getByLabel("Last name")).toHaveValue(last);
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm a system admin changes their name in Your account, the menu and the System admins page show it at once and after reloading, and a blank name is refused", async ({
  page,
  context,
}, testInfo) => {
  const last = madeUpLastName();
  const newLast = madeUpLastName();
  const me = await makeSystemAdmin(undefined, {
    firstName: "Morgan",
    lastName: last,
  });
  try {
    await signInSystemAdmin(context, me.email);
    await page.goto("/system");
    await click(accountButton(page, `Morgan ${last}`));
    await click(page.getByRole("menuitem", { name: "Your account" }));

    // A blank name saves nothing.
    await page.getByLabel("First name").fill("");
    await click(page.getByRole("button", { name: "Save name" }));
    await page.reload();
    await expect(page.getByLabel("First name")).toHaveValue("Morgan");
    await expect(accountButton(page, `Morgan ${last}`)).toBeVisible();

    await page.getByLabel("First name").fill("Alex");
    await page.getByLabel("Last name").fill(newLast);
    await click(page.getByRole("button", { name: "Save name" }));
    await expect(
      page.getByText("Saved. Your name shows everywhere at once."),
    ).toBeVisible();
    await expect(accountButton(page, `Alex ${newLast}`)).toBeVisible();
    await shot(page, testInfo, "name-changed");

    await page.reload();
    await expect(page.getByLabel("First name")).toHaveValue("Alex");
    await expect(accountButton(page, `Alex ${newLast}`)).toBeVisible();

    await page.goto("/system/system-admins");
    const row = rowFor(page, me.email);
    await expect(row).toContainText(`Alex ${newLast}`);
    await expect(row).not.toContainText(`Morgan ${last}`);
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm the System admins page gives each row the name and the email, shows the email alone for one who hasn't given a name, and marks the viewer as You", async ({
  page,
  context,
}, testInfo) => {
  test.skip(isPhone(page), "A desktop table");
  const last = madeUpLastName();
  const named = await makeSystemAdmin(undefined, {
    firstName: "Sam",
    lastName: last,
  });
  const unnamed = await makeSystemAdmin(undefined, { unnamed: true });
  const other = await context.browser()!.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: page.viewportSize(),
  });
  try {
    await signInSystemAdmin(context, named.email);
    await page.goto("/system/system-admins");

    const mine = rowFor(page, named.email);
    await expect(mine).toContainText(`Sam ${last}`);
    await expect(mine).toContainText(named.email);
    await expect(mine).toContainText("You");

    const theirs = rowFor(page, unnamed.email);
    await expect(theirs).toContainText(unnamed.email);
    await expect(theirs).not.toContainText("You");

    // They give a name from their own browser, and the page then shows it.
    await signInSystemAdmin(other, unnamed.email);
    const theirPage = await other.newPage();
    const theirLast = madeUpLastName();
    await giveName(theirPage, "Casey", theirLast);
    await page.reload();
    await expect(rowFor(page, unnamed.email)).toContainText(
      `Casey ${theirLast}`,
    );
    await expect(rowFor(page, unnamed.email)).toContainText(unnamed.email);
    await shot(page, testInfo, "system-admins-names");
  } finally {
    await other.close();
    await removeSystemAdminRow(named.id);
    await removeSystemAdminRow(unnamed.id);
  }
});

// --- "Added by" --------------------------------------------------------------

const ADMINS_LOCK = 40_000_078;

test("Confirm an admin a system admin added says Added by their name and system admin on the system Admins page and on the chapter's Admins tab", async ({
  page,
  context,
}, testInfo) => {
  test.skip(isPhone(page), "Officers' tables are read on desktop");
  test.setTimeout(90_000);
  const lock = await getDb().$client.connect();
  await lock.query("select pg_advisory_lock($1)", [ADMINS_LOCK]);
  const first = "Morgan";
  const last = madeUpLastName();
  const me = await makeSystemAdmin(undefined, {
    firstName: first,
    lastName: last,
  });
  const person = await makeMember({
    lastName: madeUpLastName().replace("Ellis", "Added"),
    signIn: true,
  });
  const added = new RegExp(`Added by ${first} ${last}, system admin`);
  const addedLower = new RegExp(`added by ${first} ${last}, system admin`);
  try {
    await signInSystemAdmin(context, me.email);
    await page.goto("/system/admins");
    await click(page.getByRole("button", { name: "Add an admin" }).first());
    const dialog = page.getByRole("dialog");
    await click(dialog.getByRole("combobox").first());
    await page.keyboard.type(person.lastName);
    await click(
      page.getByRole("option", { name: new RegExp(person.lastName) }).first(),
    );
    await click(
      dialog.getByRole("button", { name: /^(Add admin|Make admin)$/ }),
    );
    await expect(dialog).toBeHidden();

    await page.reload();
    await expect(rowFor(page, person.lastName)).toContainText(added);
    await shot(page, testInfo, "system-admins-added-by");
    // The chapter's tab words it in lowercase after "Admin since <date> ·".

    await context.clearCookies();
    await signIn(context, SEEDED.admin);
    await page.goto("/permissions?tab=admins");
    await click(page.getByRole("tab", { name: /^Admins/ }));
    await expect(rowFor(page, person.lastName)).toContainText(addedLower);
  } finally {
    await getDb()
      .delete(systemGrants)
      .where(eq(systemGrants.memberId, person.id));
    await getDb().delete(admins).where(eq(admins.memberId, person.id));
    await removeSystemAdminRow(me.id);
    await lock.query("select pg_advisory_unlock($1)", [ADMINS_LOCK]);
    lock.release();
  }
});
