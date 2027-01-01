import type { Page } from "@playwright/test";
import type { PoolClient } from "pg";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { admins } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { answerDiscard, expectNoDialog } from "./discard-helpers";
import { main, makeMember, tag } from "./roster-helpers";

// The Admins tab of Role assignments. Who can change what, the last-admin
// refusals in every action, and terms leaving the role alone are tested in
// admin-role.test.ts (Vitest).
//
// SHARED STATE: the seed has one admin, so the Admins tab starts in its
// only-admin state. Tests here take a database lock so one never adds an admin
// while another expects there to be only one. Each test makes its own members (a random tag in the last
// name) and removes the admin rows it made.
//
// Assumed from the design: the Admins tab is on Role assignments, /roles?tab=admins,
// and is named "Admins" followed by its count. Add an admin is a dialog (a sheet on phones)
// with a picker (a combobox whose results are options named by the member's
// name). A row's "..." button is named "More for {name}".

needsDatabase();

const LOCK = 40_000_078;
test.beforeEach(async ({}, testInfo) => {
  if (!process.env.DATABASE_URL) return;
  const lock = await getDb().$client.connect();
  await lock.query("select pg_advisory_lock($1)", [LOCK]);
  testInfo.annotations.push({ type: "lock" });
  held.set(testInfo.testId, lock);
});
test.afterEach(async ({}, testInfo) => {
  const lock = held.get(testInfo.testId);
  if (!lock) return;
  await lock.query("select pg_advisory_unlock($1)", [LOCK]);
  lock.release();
});
const held = new Map<string, PoolClient>();

const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog")).first();

const nameOf = (m: { lastName: string }) => `Pat ${m.lastName}`;

async function openAdmins(page: Page) {
  await page.goto("/roles?tab=admins");
  await expect(page.getByRole("tab", { name: /^Admins/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
}

test("Confirm an admin finds the Admins tab with its explanation, the seeded admin as a row and the Add an admin button", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await openAdmins(page);
  const m = main(page);
  await expect(
    m.getByText(
      "Admins can change everyone's permissions. The role doesn't end with the term.",
    ),
  ).toBeVisible();
  await expect(m.getByText("Riley Nguyen", { exact: true })).toBeVisible();
  await expect(
    m.getByText(
      "Riley Nguyen is the only admin. Add another admin before removing them.",
    ),
  ).toBeVisible();
  await expect(
    m.getByRole("button", { name: "More for Riley Nguyen" }),
  ).toHaveCount(0);
  await expect(m.getByText(/Admin since/).first()).toBeVisible();
  await expect(m.getByRole("button", { name: "Add an admin" })).toBeVisible();
  await shot(page, testInfo, "admins-tab");
});

test("Confirm an admin gives the admin role to an alum with an HQ account by name, sees the toast and the new row, and can remove it again after a confirmation, a discarded choice not being there the next time", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const person = await makeMember({ lastName: `Aa${t}`, signIn: true });
  const name = nameOf(person);
  try {
    await openAdmins(page);
    await click(main(page).getByRole("button", { name: "Add an admin" }));
    const add = dialog(page);
    await expect(
      add.getByRole("heading", { name: "Add an admin" }),
    ).toBeVisible();
    await expect(
      add.getByText("Officers, members and alumni can all be admins."),
    ).toBeVisible();
    const choose = async () => {
      const field = add.getByRole("combobox").first();
      await click(field);
      await page.keyboard.type(person.lastName);
      await click(
        page.getByRole("option", { name: new RegExp(person.lastName) }).first(),
      );
      const done = page.getByRole("button", { name: "Done" });
      if (isPhone(page) && (await done.isVisible())) await click(done);
    };
    const chosen = add.getByRole("button", { name: `Clear ${name}` });

    // A choice thrown away isn't there the next time.
    await choose();
    await expect(chosen).toBeVisible();
    await page.keyboard.press("Escape");
    await answerDiscard(page, "Discard");
    await expectNoDialog(page);
    await click(main(page).getByRole("button", { name: "Add an admin" }));
    await expect(
      add.getByRole("combobox", { name: "Search everyone with an account" }),
    ).toHaveValue("");
    await expect(chosen).toHaveCount(0);

    await choose();
    // The sheet closes onto the box that now shows who was chosen.
    if (isPhone(page)) {
      await expect(
        add.getByRole("combobox", {
          name: "Search everyone with an account",
        }),
      ).toBeFocused();
    }
    await shot(page, testInfo, "add-an-admin");
    await click(add.getByRole("button", { name: "Make admin" }));

    await expect(page.getByText(`${name} is now an admin.`)).toBeVisible();
    const row = main(page).getByText(name);
    await expect(row).toBeVisible();
    expect(
      await getDb().select().from(admins).where(eq(admins.memberId, person.id)),
    ).toHaveLength(1);
    await shot(page, testInfo, "admin-added");

    await click(main(page).getByRole("button", { name: `More for ${name}` }));
    await click(page.getByRole("menuitem", { name: "Remove admin role…" }));
    const confirm = dialog(page);
    await expect(
      confirm.getByRole("heading", { name: `Remove ${name} as an admin?` }),
    ).toBeVisible();
    await expect(
      confirm.getByText("They lose admin permissions now. Other grants stay."),
    ).toBeVisible();
    await shot(page, testInfo, "remove-admin-confirmation");
    await click(confirm.getByRole("button", { name: "Remove admin" }));
    await expect(confirm).toBeHidden();
    await expect(main(page).getByText(name)).toHaveCount(0);
    expect(
      await getDb().select().from(admins).where(eq(admins.memberId, person.id)),
    ).toHaveLength(0);
  } finally {
    await getDb()
      .delete(admins)
      .where(inArray(admins.memberId, [person.id]));
  }
});

test("Confirm the Admin role's page has no form and links to Role assignments", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/permissions");
  await click(main(page).getByRole("link", { name: /^Admin/ }));
  await expect(
    page.getByText(
      "Admins have every permission. The role is assigned from a member's page or Role assignments, and has no term.",
    ),
  ).toBeVisible();
  await click(page.getByRole("link", { name: "Go to Role assignments" }));
  await expect(page).toHaveURL(/\/roles\?tab=admins/);
});
