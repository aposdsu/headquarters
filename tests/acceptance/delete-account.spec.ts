import type { Page } from "@playwright/test";
import type { PoolClient } from "pg";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  accounts,
  credits,
  members,
  requirements,
  requirementTerms,
} from "../../server/db/schema.ts";
import { grantOnly } from "./invitations-helpers";
import {
  grantRoster,
  main,
  makeMember,
  tag,
  THIS_TERM,
} from "./roster-helpers";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";
import { expectNoDialog } from "./discard-helpers";

// Deleting a member's account, screens: the "..." menu entry, the "What
// changes" confirmation with its typed-name guard, the Removed tab entry, a
// deleted account's profile, the name staying on credit, and the refusal for
// the chapter's only admin. The action's rules (what is deleted, who may, the
// audit entry) are in delete-account.test.ts; the switched-off server is in
// delete-account.switches-off.spec.ts.
//
// SHARED STATE: every test makes its own officer and member. The one that opens
// the seeded admin's menu holds the same database lock as the other last-admin
// tests.
//
// Assumed markup: the "..." button on /members/<id> is named "More for <name>"
// (or "More actions"); its menu item is "Delete account…"; the Removed tab is
// on /members/manage.

needsDatabase();

const ADMIN_LOCK = 40_000_078;

/** An officer who may delete accounts and sees full names. */
async function makeDeleter(t: string) {
  const officer = await makeMember({ lastName: `Deleter${t}`, signIn: true });
  await grantOnly(officer.id, "delete-an-account");
  await grantRoster(officer.id);
  return officer;
}

const profile = (id: string) => `/members/${id}`;
const moreButton = (page: Page) =>
  page.getByRole("button", { name: /^More (actions|for )/ });
const deleteItem = (page: Page) =>
  page.getByRole("menuitem", { name: "Delete account…" });
const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog")).first();

async function openDeleteDialog(page: Page) {
  await click(moreButton(page));
  await click(deleteItem(page));
  const d = dialog(page);
  await expect(d).toBeVisible();
  return d;
}

async function deleteAccountOf(page: Page, name: string) {
  const d = await openDeleteDialog(page);
  await d.getByLabel(/^Type .* to confirm$/).fill(name);
  await click(d.getByRole("button", { name: "Delete account", exact: true }));
  await expect(page.getByText("Account deleted.")).toBeVisible();
}

test("Confirm an officer deletes an account from the More menu: the dialog says what changes, Delete account stays disabled until the name is typed, and the toast and Removed tab show it done", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeDeleter(t);
  const target = await makeMember({
    lastName: `Okafor${t}`,
    signIn: true,
    phone: "555-0100",
    birthday: [4, 9],
  });
  const name = `Pat Okafor${t}`;

  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  const d = await openDeleteDialog(page);
  await expect(
    d.getByRole("heading", { name: `Delete ${name}'s account?` }),
  ).toBeVisible();
  await expect(
    d.getByText(
      "This can't be undone. HQ deletes their personal details and keeps their name in the chapter's history.",
    ),
  ).toBeVisible();
  await expect(d.getByText("What changes")).toBeVisible();
  await expect(d.getByText("Removed from the chapter")).toBeVisible();
  await expect(d.getByText("Personal details deleted")).toBeVisible();
  await expect(
    d.getByText(
      "Contact details, address, birthday, photo, profile fields and Google connection",
    ),
  ).toBeVisible();
  await expect(d.getByText("Name kept")).toBeVisible();
  await expect(
    d.getByText("On past events, credit and payments"),
  ).toBeVisible();

  const confirm = d.getByRole("button", {
    name: "Delete account",
    exact: true,
  });
  const field = d.getByLabel(`Type ${name} to confirm`);
  await expect(confirm).toBeDisabled();
  await field.fill("Pat");
  await expect(confirm).toBeDisabled();
  await shot(page, testInfo, "delete-confirmation");

  // Case and extra spaces don't matter.
  await field.fill(`  ${name.toLowerCase().replace(" ", "   ")} `);
  await expect(confirm).toBeEnabled();
  await click(confirm);
  await expect(page.getByText("Account deleted.")).toBeVisible();
  await expect(d).toBeHidden();
  await shot(page, testInfo, "delete-done");

  // The Removed tab opens, with who deleted the account and no Restore.
  await expect(page.getByRole("tab", { name: /^Removed/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const m = main(page);
  const entry = m
    .getByRole("row", { name: new RegExp(name) })
    .or(m.getByRole("listitem").filter({ hasText: name }))
    .first();
  await expect(entry).toBeVisible();
  await expect(entry).toContainText("Account deleted");
  await expect(entry).toContainText(`Pat Deleter${t}`);
  await expect(entry.getByRole("button", { name: "Restore…" })).toHaveCount(0);
  await shot(page, testInfo, "deleted-in-removed-tab");
});

test("Confirm Cancel, or Escape over part of the typed name, closes the delete dialog without asking and deletes nothing", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeDeleter(t);
  const target = await makeMember({ lastName: `Keep${t}`, signIn: true });
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  const d = await openDeleteDialog(page);
  // The name typed to confirm isn't something to save.
  await d.getByLabel(/^Type .* to confirm$/).fill("Pat");
  await page.keyboard.press("Escape");
  await expectNoDialog(page);
  await openDeleteDialog(page);
  await click(d.getByRole("button", { name: "Cancel" }));
  await expectNoDialog(page);
  await expect(page.getByText("Account deleted.")).toHaveCount(0);
  await expect(moreButton(page)).toBeVisible();
});

test("Confirm a deleted account's profile shows the initials, the name, an Account deleted label and one muted line, with no Edit profile, More menu or personal details", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeDeleter(t);
  const target = await makeMember({
    lastName: `Gone${t}`,
    signIn: true,
    phone: "555-0199",
    email: `gone-${t}@example.test`,
  });
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  await deleteAccountOf(page, `Pat Gone${t}`);

  await page.goto(profile(target.id));
  await expect(
    page.getByRole("heading", { name: new RegExp(`Pat Gone${t}`) }),
  ).toBeVisible();
  await expect(
    page.getByText("Account deleted", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByText(
      /This account was deleted .*\. Its name stays on past events and credit\./,
    ),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Edit profile" })).toHaveCount(0);
  await expect(moreButton(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Restore…" })).toHaveCount(0);
  await expect(page.getByText("555-0199")).toHaveCount(0);
  await expect(page.getByText(`gone-${t}@example.test`)).toHaveCount(0);
  await shot(page, testInfo, "deleted-profile");
});

test("Confirm a deleted account's name still shows on the credit it earned", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeDeleter(t);
  await grantOnly(officer.id, "set-requirements");
  const target = await makeMember({ lastName: `Credited${t}`, signIn: true });
  const db = getDb();
  const [req] = await db
    .insert(requirements)
    .values({ name: `Service ${t}`, color: "blue", kind: "hours" })
    .returning({ id: requirements.id });
  await db
    .insert(requirementTerms)
    .values({ requirementId: req!.id, termId: THIS_TERM });
  await db.insert(credits).values({
    requirementId: req!.id,
    termId: THIS_TERM,
    memberId: target.id,
    amount: 120,
    note: `Beach cleanup ${t}`,
  });

  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  await deleteAccountOf(page, `Pat Credited${t}`);

  await page.goto(`/requirements/${req!.id}`);
  await click(page.getByRole("tab", { name: "Credit" }));
  await expect(
    page.getByText(`Pat Credited${t}`).filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByText(`Beach cleanup ${t}`).filter({ visible: true }).first(),
  ).toBeVisible();
});

test("Confirm deleting the chapter's only admin opens the refusal dialog instead of the confirmation, with a Permissions link and Close", async ({
  context,
  page,
}, testInfo) => {
  const lock: PoolClient = await getDb().$client.connect();
  await lock.query("select pg_advisory_lock($1)", [ADMIN_LOCK]);
  try {
    const t = tag();
    const officer = await makeDeleter(t);
    const [admin] = await getDb()
      .select({ id: members.id })
      .from(members)
      .innerJoin(accounts, eq(accounts.id, members.accountId))
      .where(eq(accounts.email, SEEDED.admin));
    await signIn(context, officer.email);
    await page.goto(profile(admin!.id));
    const d = await openDeleteDialog(page);
    await expect(
      d.getByRole("heading", { name: "Riley Nguyen can't be deleted" }),
    ).toBeVisible();
    await expect(
      d.getByText(
        "They're the chapter's only admin, and someone has to be able to change permissions. Make another member an admin in Permissions first.",
      ),
    ).toBeVisible();
    await expect(d.getByRole("link", { name: "Permissions" })).toBeVisible();
    await expect(d.getByLabel(/^Type .* to confirm$/)).toHaveCount(0);
    await expect(
      d.getByRole("button", { name: "Delete account", exact: true }),
    ).toHaveCount(0);
    await shot(page, testInfo, "last-admin-delete");
    await click(d.getByRole("button", { name: "Close" }));
    await expect(d).toBeHidden();
  } finally {
    await lock.query("select pg_advisory_unlock($1)", [ADMIN_LOCK]);
    lock.release();
  }
});

test("Confirm an officer who may only remove members sees Remove from chapter but no Delete account", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeMember({ lastName: `Rem${t}`, signIn: true });
  await grantOnly(officer.id, "remove-members");
  await grantRoster(officer.id);
  const target = await makeMember({ lastName: `Safe${t}`, signIn: true });
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  await click(moreButton(page));
  await expect(
    page.getByRole("menuitem", { name: "Remove from chapter…" }),
  ).toBeVisible();
  await expect(deleteItem(page)).toHaveCount(0);
});

test("Confirm an officer without any member permission sees no Delete account entry", async ({
  context,
  page,
}) => {
  const t = tag();
  const roster = await makeMember({ lastName: `Rost${t}`, signIn: true });
  await grantRoster(roster.id);
  const target = await makeMember({ lastName: `Plain${t}`, signIn: true });
  await signIn(context, roster.email);
  await page.goto(profile(target.id));
  await expect(page.getByRole("heading", { name: /Plain/ })).toBeVisible();
  if (await moreButton(page).count()) await click(moreButton(page));
  await expect(deleteItem(page)).toHaveCount(0);
});
