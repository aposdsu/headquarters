import type { Page } from "@playwright/test";
import type { PoolClient } from "pg";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { admins, grants, notifications } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { officerWith, revoke } from "./officer-table-helpers";
import { main, makeMember, tag } from "./roster-helpers";

// Who can give roles, as people see it: an officer with "Assign roles" who
// isn't an admin gives the admin role and every admin is told, can't give a
// role to themselves, and an officer with only "Change permissions" doesn't
// see the controls. The refusals in every action, the audit entries and who is
// told are tested in assign-roles.test.ts (Vitest).
//
// SHARED STATE: the seed has one admin, and other specs expect that, so each
// test takes the admin role tests' database lock, and removes the admin rows,
// grants and notifications it made.
//
// Where it is: Role assignments is /roles (its Admins tab is /roles?tab=admins, with
// "Add an admin"), and "Assign a role" is a dialog (a sheet on phones) with
// "Role" and "Recipient" fields and an "Assign" button; its refusal is a
// line in the dialog. A member's page has a Roles box with "Assign a role" and
// "Make an admin…". A refusal reads "You can't assign a role to yourself." and
// "Another person who can assign roles has to do it."

needsDatabase();

const LOCK = 40_000_078;
const held = new Map<string, PoolClient>();
test.beforeEach(async ({}, testInfo) => {
  if (!process.env.DATABASE_URL) return;
  const lock = await getDb().$client.connect();
  await lock.query("select pg_advisory_lock($1)", [LOCK]);
  held.set(testInfo.testId, lock);
});
test.afterEach(async ({}, testInfo) => {
  const lock = held.get(testInfo.testId);
  if (!lock) return;
  await lock.query("select pg_advisory_unlock($1)", [LOCK]);
  lock.release();
});

const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog")).first();

async function choosePerson(page: Page, lastName: string) {
  // Assign a role has selects for Role and Term, which are comboboxes too; the
  // picker is the one that isn't a select.
  const field = dialog(page)
    .getByRole("combobox")
    .and(page.locator(":not(select)"))
    .first();
  await click(field);
  await page.keyboard.type(lastName);
  await click(page.getByRole("option", { name: new RegExp(lastName) }).first());
  const done = page.getByRole("button", { name: "Done" });
  if (isPhone(page) && (await done.isVisible())) await click(done);
}

async function openAddAnAdmin(page: Page) {
  await page.goto("/roles?tab=admins");
  await click(main(page).getByRole("button", { name: "Add an admin" }));
  await expect(
    dialog(page).getByRole("heading", { name: "Add an admin" }),
  ).toBeVisible();
}

test(
  "Confirm an officer with Assign roles who isn't an admin makes someone an admin from their page's Roles box, and the admin is told who was made an admin and by whom",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const officer = await officerWith("assign-roles");
    await signIn(context, officer.email);
    const person = await makeMember({
      lastName: `Aa${tag()}`,
      signIn: true,
    });
    const name = `Pat ${person.lastName}`;
    try {
      await page.goto(`/members/${person.id}`);
      const box = main(page).getByRole("region", { name: "Roles" });
      await expect(box.getByText("No roles given directly.")).toBeVisible();
      await click(box.getByRole("button", { name: "Make an admin…" }));
      await expect(
        dialog(page).getByRole("heading", {
          name: `Make ${name} an admin?`,
        }),
      ).toBeVisible();
      await shot(page, testInfo, "assign-roles-add-an-admin");
      await click(dialog(page).getByRole("button", { name: "Make admin" }));
      await expect(page.getByText(`${name} is now an admin.`)).toBeVisible();
      await expect(
        box.getByRole("button", {
          name: `Remove admin role from ${name}`,
        }),
      ).toBeVisible();
      await shot(page, testInfo, "assign-roles-admin-added");

      const told = await getDb()
        .select()
        .from(notifications)
        .where(eq(notifications.kind, "admin-made"));
      const mine = told.filter((n) =>
        (n.parts as { text: string }[]).some((p) => p.text === name),
      );
      expect(mine.length).toBeGreaterThan(0);
      expect(mine.map((n) => n.memberId)).not.toContain(officer.id);
      expect(mine.map((n) => n.memberId)).not.toContain(person.id);
    } finally {
      await getDb()
        .delete(admins)
        .where(inArray(admins.memberId, [person.id]));
      const rows = await getDb()
        .select()
        .from(notifications)
        .where(eq(notifications.kind, "admin-made"));
      const ours = rows
        .filter((n) =>
          (n.parts as { text: string }[]).some((p) => p.text === name),
        )
        .map((n) => n.id);
      if (ours.length) {
        await getDb()
          .delete(notifications)
          .where(inArray(notifications.id, ours));
      }
    }
  },
);

test(
  "Confirm someone with Assign roles who chooses themselves for the admin role is refused with a line saying another person has to do it",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const officer = await officerWith("assign-roles");
    await signIn(context, officer.email);
    try {
      await openAddAnAdmin(page);
      await choosePerson(page, officer.lastName);
      await click(dialog(page).getByRole("button", { name: "Make admin" }));
      await expect(
        dialog(page).getByText("You can't make yourself an admin."),
      ).toBeVisible();
      await expect(
        dialog(page).getByText(
          "Another person who can assign roles has to do it.",
        ),
      ).toBeVisible();
      await shot(page, testInfo, "assign-roles-self-admin-refused");
    } finally {
      await getDb()
        .delete(admins)
        .where(inArray(admins.memberId, [officer.id]));
    }
    expect(
      await getDb()
        .select()
        .from(admins)
        .where(eq(admins.memberId, officer.id)),
    ).toHaveLength(0);
  },
);

test(
  "Confirm someone with Assign roles who assigns a role to themselves from Role assignments is refused with the same line, and no grant is made",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const officer = await officerWith("assign-roles");
    await signIn(context, officer.email);
    const before = await getDb()
      .select()
      .from(grants)
      .where(eq(grants.memberId, officer.id));
    await page.goto("/roles");
    await click(page.getByRole("button", { name: "Assign a role" }).first());
    await dialog(page)
      .getByLabel("Role")
      .selectOption({ label: "Event organiser" });
    await choosePerson(page, officer.lastName);
    await click(
      dialog(page).getByRole("button", { name: "Assign", exact: true }),
    );
    await expect(
      dialog(page).getByText("You can't assign a role to yourself."),
    ).toBeVisible();
    await expect(
      dialog(page).getByText(
        "Another person who can assign roles has to do it.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "assign-roles-self-grant-refused");
    const after = await getDb()
      .select()
      .from(grants)
      .where(eq(grants.memberId, officer.id));
    expect(after).toHaveLength(before.length);
  },
);

test(
  "Confirm someone with Assign roles who assigns a role a member already has for the term is refused in the dialog naming the role, and no second assignment is made",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const officer = await officerWith("assign-roles");
    await signIn(context, officer.email);
    const person = await makeMember({
      lastName: `Cc${tag()}`,
      signIn: true,
    });
    try {
      await page.goto("/roles");
      for (const attempt of [1, 2]) {
        await click(
          page.getByRole("button", { name: "Assign a role" }).first(),
        );
        await dialog(page)
          .getByLabel("Role")
          .selectOption({ label: "Event organiser" });
        await choosePerson(page, person.lastName);
        await click(
          dialog(page).getByRole("button", { name: "Assign", exact: true }),
        );
        if (attempt === 1) {
          await expect(
            page.getByText(/^Assigned Event organiser to /),
          ).toBeVisible();
          await expect(dialog(page)).toBeHidden();
        }
      }
      await expect(
        dialog(page).getByText(
          new RegExp(
            `Event organiser is already granted to .*${person.lastName}`,
          ),
        ),
      ).toBeVisible();
      await shot(page, testInfo, "assign-roles-already-assigned-refused");
      expect(
        await getDb()
          .select()
          .from(grants)
          .where(eq(grants.memberId, person.id)),
      ).toHaveLength(1);
    } finally {
      await getDb().delete(grants).where(eq(grants.memberId, person.id));
    }
  },
);

test(
  "Confirm someone with Assign roles assigns a role to another member from their page, sees it in the Roles box, and takes it away with its x",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const officer = await officerWith("assign-roles");
    await signIn(context, officer.email);
    const person = await makeMember({ lastName: `Bb${tag()}` });
    const name = `Pat ${person.lastName}`;
    try {
      await page.goto(`/members/${person.id}`);
      const box = main(page).getByRole("region", { name: "Roles" });
      await click(box.getByRole("button", { name: "Assign a role" }));
      await expect(
        dialog(page).getByRole("heading", { name: `Assign a role to ${name}` }),
      ).toBeVisible();
      await dialog(page)
        .getByLabel("Role")
        .selectOption({ label: "Event organiser" });
      await click(
        dialog(page).getByRole("button", { name: "Assign", exact: true }),
      );
      await expect(
        page.getByText(/^Assigned Event organiser to /),
      ).toBeVisible();
      await expect(box.getByText("Event organiser")).toBeVisible();
      await shot(page, testInfo, "assign-roles-given-from-member");

      if (isPhone(page)) {
        // On phones the row opens its sheet, which has the removal.
        await click(box.getByRole("button", { name: /^Event organiser/ }));
        await click(
          dialog(page).getByRole("button", { name: "Remove assignment…" }),
        );
      } else {
        await click(
          box.getByRole("button", {
            name: `Remove Event organiser from ${name}`,
          }),
        );
      }
      await expect(
        dialog(page).getByRole("heading", { name: "Remove this assignment?" }),
      ).toBeVisible();
      await click(
        dialog(page).getByRole("button", { name: "Remove assignment" }),
      );
      await expect(box.getByText("No roles given directly.")).toBeVisible();
      expect(
        await getDb()
          .select()
          .from(grants)
          .where(eq(grants.memberId, person.id)),
      ).toHaveLength(0);
    } finally {
      await getDb().delete(grants).where(eq(grants.memberId, person.id));
    }
  },
);

test(
  "Confirm an officer with only Change permissions has no Role assignments page and no Roles box on a member's page, and Permissions has no Grants or Admins tabs",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const officer = await officerWith("change-permissions");
    try {
      await signIn(context, officer.email);
      const person = await makeMember({ lastName: `Cc${tag()}` });

      await page.goto("/roles");
      await expect(page.getByText("You don't have access.")).toBeVisible();
      await shot(page, testInfo, "assign-roles-no-roles-given");

      await page.goto("/permissions");
      await expect(
        main(page).getByRole("link", { name: /^Event organiser/ }),
      ).toBeVisible();
      await expect(page.getByRole("tab", { name: /^Assignments/ })).toHaveCount(
        0,
      );
      await expect(page.getByRole("tab", { name: /^Admins/ })).toHaveCount(0);

      await page.goto(`/members/${person.id}`);
      await expect(main(page).getByText(person.lastName).first()).toBeVisible();
      await expect(
        main(page).getByRole("region", { name: "Roles" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Assign a role" }),
      ).toHaveCount(0);
    } finally {
      await revoke(officer.id, "change-permissions");
    }
  },
);

test(
  "Confirm the old Grants and Admins addresses on Permissions open Role assignments",
  { tag: "@both" },
  async ({ context, page }) => {
    const officer = await officerWith("assign-roles");
    await signIn(context, officer.email);
    for (const [from, to] of [
      ["/permissions?tab=grants", /\/roles(\?tab=grants)?$/],
      ["/permissions/grants", /\/roles(\?tab=grants)?$/],
      ["/permissions?tab=admins", /\/roles\?tab=admins$/],
      ["/permissions/admins", /\/roles\?tab=admins$/],
    ] as const) {
      await page.goto(from);
      await expect(page).toHaveURL(to);
    }
  },
);

test(
  "Confirm the Assign a role dialog says it couldn't load the roles when they can't be read, and a Try again button loads them",
  { tag: "@desktop" },
  async ({ context, page }, testInfo) => {
    const officer = await officerWith("assign-roles");
    await signIn(context, officer.email);
    const person = await makeMember({ lastName: `Dd${tag()}` });
    await page.goto(`/members/${person.id}`);
    const box = main(page).getByRole("region", { name: "Roles" });
    await expect(box).toBeVisible();

    // Every Server Action call fails to reach the server, as when the
    // connection drops.
    const fails = (route: import("@playwright/test").Route) =>
      route.request().method() === "POST" &&
      route.request().headers()["next-action"]
        ? route.abort("failed")
        : route.fallback();
    await page.route("**/*", fails);

    await click(box.getByRole("button", { name: "Assign a role" }));
    await expect(
      dialog(page).getByText("Couldn't load the roles. Try again."),
    ).toBeVisible();
    await expect(dialog(page).getByLabel("Role")).toHaveCount(0);
    await shot(page, testInfo, "assign-roles-dialog-load-failed");

    await page.unroute("**/*", fails);
    await click(dialog(page).getByRole("button", { name: "Try again" }));
    await expect(dialog(page).getByLabel("Role")).toBeVisible();
    await expect(
      dialog(page).getByText("Couldn't load the roles. Try again."),
    ).toHaveCount(0);
  },
);
