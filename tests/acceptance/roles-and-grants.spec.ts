import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { grants, rolePermissions, roles } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { test, expect } from "../support/test";
import {
  SEEDED,
  click,
  expectMenuOrder,
  heading,
  isPhone,
  link,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";
import { THIS_TERM, main, makeMember, tag } from "./roster-helpers";
import { REFUSED_OR_NOT_FOUND } from "./refused-page";
import {
  answers,
  closeAgain,
  heightOf,
  openWithoutScripts,
} from "./first-drawing-helpers";

// Roles and grants, screens: the Permissions page (roles and the member
// look-up), Role assignments (every grant for a term), a role's page and Give a
// role. Whether a grant really gives and removes
// permissions, and every refusal, is tested in roles-and-grants.test.ts
// (Vitest): every spec shares one seeded database whose roles other specs rely
// on. The switched-off server is in roles-and-grants.switches-off.spec.ts.
//
// SHARED STATE: each test makes its own roles (named with a random tag) and
// members, and deletes its roles at the end.
//
// Assumed from the design: Permissions is /permissions (no tabs), Role assignments
// is /roles, a role's page is /permissions/roles/{id} (new:
// /permissions/roles/new) and Assign a role is a dialog (a sheet on phones)
// opened by "Assign a role". Role form fields are "Name" and a checkbox per
// permission named by its label. In Assign a role the fields are "Role" (a
// select), "Recipient" (a combobox whose results are options named by the
// member's name) and "Term" (a select); the current term is Fall 2026. On
// desktop Role assignments is a table whose row has an x button to remove the
// grant; on phones tapping the grant's row opens a sheet with "Remove
// grant…". Confirmations are dialogs (or alert dialogs).

needsDatabase();

const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog")).first();

/** A role made straight in the database, so a test needn't go through the form. */
async function makeRole(name: string, permissions: string[]) {
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values(
      permissions.map((permission) => ({ roleId: role!.id, permission })),
    );
  return role!.id;
}

const dropRole = (name: string) =>
  getDb().delete(roles).where(eq(roles.name, name));

async function grantsOf(roleId: string) {
  return getDb().select().from(grants).where(eq(grants.roleId, roleId));
}

/** Opens Assign a role from Role assignments. */
async function openGiveRole(page: Page) {
  await page.goto("/roles");
  await click(page.getByRole("button", { name: "Assign a role" }).first());
  await expect(
    dialog(page).getByRole("heading", { name: "Assign a role" }),
  ).toBeVisible();
}

/** Fills Assign a role for one member and submits it. */
async function grantTo(page: Page, role: string, lastName: string) {
  await openGiveRole(page);
  await dialog(page)
    .getByLabel("Role", { exact: true })
    .selectOption({ label: role });
  const field = dialog(page).getByRole("combobox", { name: /Recipient/ });
  await click(field);
  await page.keyboard.type(lastName);
  await click(page.getByRole("option", { name: new RegExp(lastName) }).first());
  const done = page.getByRole("button", { name: "Done" });
  if (isPhone(page) && (await done.isVisible())) await click(done);
  await click(
    dialog(page).getByRole("button", { name: "Assign", exact: true }),
  );
}

test("Confirm the Permissions page has no Grants or Admins tabs, offers finding a member's permissions, lists the built-in Admin role and the starter role Event organiser, and opens a role from its row", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/permissions");
  await expect(
    page.getByRole("heading", { name: "Permissions" }).first(),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: /^Assignments/ })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /^Admins/ })).toHaveCount(0);
  await expect(
    page.getByRole("combobox", { name: "Find a member's permissions" }),
  ).toBeVisible();
  const m = main(page);
  const admin = m.getByRole("link", { name: /^Admin/ });
  await expect(admin).toContainText("Built in");
  await expect(admin).toContainText("All permissions");
  await expect(m.getByRole("link", { name: /^Event organiser/ })).toBeVisible();
  await expect(m.getByRole("button", { name: "New role" })).toBeVisible();
  await shot(page, testInfo, "roles-tab");

  await click(m.getByRole("link", { name: /^Event organiser/ }));
  await expect(
    page.getByRole("heading", { name: "Event organiser" }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: /^Edit all calendars/ }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: /^Close events/ }),
  ).not.toBeChecked();

  await page.goto("/permissions");
  await click(m.getByRole("link", { name: /^Admin/ }));
  await expect(
    page.getByText(
      "Admins have every permission. The role is assigned from a member's page or Role assignments, and has no term.",
    ),
  ).toBeVisible();
});

test("Confirm an admin who creates a role with permissions chosen under HQ's headings sees it in the Permissions list, and the form says what's missing or taken first", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const name = `Money team ${tag()}`;
  try {
    await page.goto("/permissions");
    await click(
      main(page)
        .getByRole("button", { name: "New role" })
        .or(main(page).getByRole("link", { name: "New role" }))
        .first(),
    );
    await expect(page).toHaveURL(/\/permissions\/roles\/new/);
    await expect(
      page.getByRole("heading", { name: "New role" }).first(),
    ).toBeVisible();
    // Permissions sit under HQ's headings, with a Choose all link on each.
    for (const h of ["Members", "Events", "Money", "Chapter"]) {
      await expect(
        main(page).getByRole("heading", { name: h, exact: true }),
      ).toBeVisible();
    }
    await expect(
      page
        .getByRole("button", { name: "Choose all" })
        .or(page.getByRole("link", { name: "Choose all" }))
        .first(),
    ).toBeVisible();

    await click(page.getByRole("button", { name: "Create role" }));
    await expect(page.getByText("Give the role a name.")).toBeVisible();
    await expect(
      page.getByText("Choose at least one permission."),
    ).toBeVisible();
    await shot(page, testInfo, "role-form-errors");

    await page.getByLabel("Name").fill(name);
    await page.getByRole("checkbox", { name: /^Manage dues and fees/ }).check();
    await page.getByRole("checkbox", { name: /^Manage the ledger/ }).check();
    await expect(page.getByText("2 chosen")).toBeVisible();
    await click(page.getByRole("button", { name: "Create role" }));

    await expect(page).toHaveURL(/\/permissions(\?|$)/);
    const row = main(page).getByRole("link", { name: new RegExp(name) });
    await expect(row).toBeVisible();
    await expect(row).toContainText("2 permissions");
    await shot(page, testInfo, "role-created");

    // A second role under the same name is refused.
    await page.goto("/permissions/roles/new");
    await page.getByLabel("Name").fill(name);
    await page.getByRole("checkbox", { name: /^Edit all calendars/ }).check();
    await click(page.getByRole("button", { name: "Create role" }));
    await expect(
      page.getByText(`There's already a role called ${name}.`),
    ).toBeVisible();
  } finally {
    await dropRole(name);
  }
});

test("Confirm Manage chapter chats is offered under Telling people things only while private messages are on", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/permissions/roles/new");
  const section = main(page)
    .locator("section")
    .filter({
      has: page.getByRole("heading", {
        name: "Telling people things",
        exact: true,
      }),
    });
  await expect(
    section.getByRole("checkbox", { name: /^Email a group/ }),
  ).toBeVisible();
  // While messages are off it would do nothing, so it isn't anywhere.
  await expect(
    page.getByRole("checkbox", { name: /^Manage chapter chats/ }),
  ).toHaveCount(switchOn("messages") ? 1 : 0);
  if (switchOn("messages")) {
    await expect(
      section.getByRole("checkbox", { name: /^Manage chapter chats/ }),
    ).toBeVisible();
  }
  await shot(page, testInfo, "role-form-chapter-chats");
});

test("Confirm a role holding Manage chapter chats counts it, in the Permissions list and on its form, only while private messages are on", async ({
  context,
  page,
}, testInfo) => {
  const name = `Chat team ${tag()}`;
  await makeRole(name, ["email-a-group", "manage-chapter-chats"]);
  try {
    await signIn(context, SEEDED.admin);
    await page.goto("/permissions");
    const row = main(page).getByRole("link", { name: new RegExp(name) });
    await expect(row).toContainText(
      switchOn("messages") ? "2 permissions ·" : "1 permission ·",
    );
    await shot(page, testInfo, "role-count-chapter-chats");

    await click(row);
    await expect(
      page.getByText(switchOn("messages") ? "2 chosen" : "1 chosen"),
    ).toBeVisible();
    await expect(
      page.getByRole("checkbox", { name: /^Manage chapter chats/ }),
    ).toHaveCount(switchOn("messages") ? 1 : 0);
  } finally {
    await dropRole(name);
  }
});

test("Confirm a role that's granted asks first when saved, listing what it adds and takes away, and deleting it says how many grants go with it", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const name = `Helpers ${t}`;
  const person = await makeMember({ lastName: `Hh${t}`, signIn: true });
  const id = await makeRole(name, ["share-calendars"]);
  await getDb()
    .insert(grants)
    .values({ roleId: id, termId: THIS_TERM, memberId: person.id });
  try {
    await page.goto(`/permissions/roles/${id}`);
    await expect(page.getByRole("heading", { name }).first()).toBeVisible();
    await expect(main(page).getByText(person.lastName)).toBeVisible();
    await page.getByRole("checkbox", { name: /^Close events/ }).check();
    await page.getByRole("checkbox", { name: /^Share calendars/ }).uncheck();
    await click(page.getByRole("button", { name: "Save changes" }));
    const confirm = dialog(page);
    await expect(confirm).toContainText(`Save changes to ${name}?`);
    await expect(confirm).toContainText(/granted 1 time/);
    await expect(confirm).toContainText("Adds: Close events");
    await expect(confirm).toContainText("Takes away: Share calendars");
    await shot(page, testInfo, "save-role-confirmation");

    // Cancelling changes nothing.
    await click(confirm.getByRole("button", { name: "Cancel" }));
    const kept = await getDb()
      .select()
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, id));
    expect(kept.map((r) => r.permission)).toEqual(["share-calendars"]);

    await click(page.getByRole("button", { name: "Save changes" }));
    await click(dialog(page).getByRole("button", { name: "Save changes" }));
    await expect(dialog(page)).toBeHidden();
    const saved = await getDb()
      .select()
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, id));
    expect(saved.map((r) => r.permission)).toEqual(["close-events"]);

    await page.goto(`/permissions/roles/${id}`);
    await click(page.getByRole("button", { name: /^Delete role/ }).first());
    const del = dialog(page);
    await expect(del).toContainText(`Delete ${name}?`);
    await expect(del).toContainText(/1 grant/);
    await click(del.getByRole("button", { name: "Delete role" }));
    await expect(dialog(page)).toBeHidden();
    expect(await grantsOf(id)).toEqual([]);
    await page.goto("/permissions");
    await expect(main(page).getByText(name)).toHaveCount(0);
  } finally {
    await dropRole(name);
  }
});

test("Confirm assigning a role to one member for the current term shows it on Role assignments, a second identical grant is refused by name, and an empty form says what's missing", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const name = `Helpers ${t}`;
  const person = await makeMember({ lastName: `Jj${t}`, signIn: true });
  const id = await makeRole(name, ["edit-all-calendars"]);
  try {
    await openGiveRole(page);
    await expect(
      dialog(page).getByText("The grant ends with the term."),
    ).toBeVisible();
    await click(
      dialog(page).getByRole("button", { name: "Assign", exact: true }),
    );
    await expect(dialog(page).getByText("Choose a role.")).toBeVisible();
    await expect(dialog(page).getByText("Choose who gets it.")).toBeVisible();
    await shot(page, testInfo, "give-role-errors");

    await grantTo(page, name, person.lastName);
    await expect(
      page.getByText(new RegExp(`Assigned ${name} to .*${person.lastName}`)),
    ).toBeVisible();
    await expect(dialog(page)).toBeHidden();
    await expect(main(page).getByText(name).first()).toBeVisible();
    await expect(main(page).getByText(person.lastName).first()).toBeVisible();
    await shot(page, testInfo, "grant-created");
    const made = await grantsOf(id);
    expect(made).toHaveLength(1);
    expect(made[0]!.memberId).toBe(person.id);
    expect(made[0]!.termId).toBe(THIS_TERM);

    await grantTo(page, name, person.lastName);
    await expect(
      dialog(page).getByText(
        new RegExp(`${name} is already granted to .*${person.lastName}`),
      ),
    ).toBeVisible();
    expect(await grantsOf(id)).toHaveLength(1);
  } finally {
    await dropRole(name);
  }
});

test("Confirm removing a grant asks first, says what the people it covers lose, and leaves the grant in place if cancelled", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const name = `Helpers ${t}`;
  const person = await makeMember({ lastName: `Kk${t}`, signIn: true });
  const id = await makeRole(name, ["edit-all-calendars"]);
  await getDb()
    .insert(grants)
    .values({ roleId: id, termId: THIS_TERM, memberId: person.id });
  try {
    await page.goto("/roles");
    const m = main(page);
    const open = async () => {
      if (isPhone(page)) {
        await click(m.getByText(person.lastName).first());
        await click(page.getByRole("button", { name: /^Remove assignment/ }));
      } else {
        await click(
          m
            .getByRole("row", { name: new RegExp(person.lastName) })
            .getByRole("button"),
        );
      }
    };
    await open();
    const confirm = dialog(page);
    await expect(confirm).toContainText("Remove this assignment?");
    await expect(confirm).toContainText(
      "The 1 member it covers loses its permissions on their next action, unless another grant gives them the same ones.",
    );
    await shot(page, testInfo, "remove-grant-confirmation");
    await click(confirm.getByRole("button", { name: "Cancel" }));
    await expect(confirm).toBeHidden();
    expect(await grantsOf(id)).toHaveLength(1);

    await open();
    await click(
      dialog(page).getByRole("button", { name: "Remove assignment" }),
    );
    await expect(dialog(page)).toBeHidden();
    await expect(m.getByText(person.lastName)).toHaveCount(0);
    expect(await grantsOf(id)).toEqual([]);
  } finally {
    await dropRole(name);
  }
});

test("Confirm Role assignments is drawn for the screen's width before the page's scripts run, and running them changes neither what the grants say nor the page's height", async ({
  context,
}) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const name = `Drawn ${t}`;
  const person = await makeMember({ lastName: `Dd${t}`, signIn: true });
  const id = await makeRole(name, ["edit-all-calendars"]);
  await getDb()
    .insert(grants)
    .values({ roleId: id, termId: THIS_TERM, memberId: person.id });
  try {
    const { tab, runScripts } = await openWithoutScripts(context, "/roles");
    const m = main(tab);
    const row = m.getByRole("row").filter({ hasText: person.lastName });
    const item = m.getByRole("listitem").filter({ hasText: person.lastName });
    const expectLayout = async () => {
      if (isPhone(tab)) {
        await expect(item).toBeVisible();
        await expect(m.getByRole("table")).toHaveCount(0);
      } else {
        await expect(m.getByRole("table")).toBeVisible();
        await expect(row).toBeVisible();
        await expect(item).toHaveCount(0);
      }
    };
    const grant = isPhone(tab) ? item : row;

    await expectLayout();
    const drawn = { height: await heightOf(m), text: await grant.innerText() };

    runScripts();
    // A phone's row opens the grant; a computer's has the button that removes it.
    const opened = dialog(tab);
    await answers(grant.getByRole("button"), opened);
    await closeAgain(tab, opened);

    await expectLayout();
    expect(await grant.innerText()).toBe(drawn.text);
    expect(Math.abs((await heightOf(m)) - drawn.height)).toBeLessThanOrEqual(1);
  } finally {
    await dropRole(name);
  }
});

test("Confirm Permissions is in the Admin group of the menu and Role assignments in the Officer group for an admin, and a member without those permissions has neither entry and is refused their addresses", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/");
  const menu = await openMenu(page);
  await expectMenuOrder(page, menu, [heading("Admin"), link("Permissions")]);
  await expect(
    menu.getByRole("link", { name: "Role assignments", exact: true }),
  ).toBeVisible();
  await shot(page, testInfo, "menu-admin-group");

  await context.clearCookies();
  await signIn(context, SEEDED.plain);
  await page.goto("/");
  const plainMenu = await openMenu(page);
  await expect(
    plainMenu.getByRole("link", { name: "Permissions" }),
  ).toHaveCount(0);
  await expect(
    plainMenu.getByRole("link", { name: "Role assignments", exact: true }),
  ).toHaveCount(0);
  for (const path of [
    "/permissions",
    "/roles",
    "/roles?tab=admins",
    "/permissions/roles/new",
  ]) {
    const res = await page.goto(path);
    const text = (await page.locator("body").innerText()).toLowerCase();
    const refused =
      [403, 404].includes(res?.status() ?? 0) ||
      REFUSED_OR_NOT_FOUND.test(text);
    expect(refused, `${path} refuses this member`).toBe(true);
    await expect(
      page.getByRole("button", { name: /New role|Assign a role/ }),
    ).toHaveCount(0);
  }
});

test("Confirm Assign a role says under the Role select what the chosen role allows, in small muted text with the permissions' labels, and nothing before a role is chosen", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const name = `Allows ${tag()}`;
  await makeRole(name, ["edit-all-calendars", "close-events"]);
  try {
    await openGiveRole(page);
    const role = dialog(page).getByLabel("Role", { exact: true });
    await expect(role).toBeVisible();
    // Before a role is chosen, no permission is listed.
    await expect(dialog(page).getByText("Edit all calendars")).toHaveCount(0);
    await expect(dialog(page).getByText(/\band \d+ more\b/)).toHaveCount(0);

    await role.selectOption({ label: name });
    const allows = dialog(page).getByText("Edit all calendars, Close events", {
      exact: true,
    });
    await expect(allows).toBeVisible();
    // It sits under the select, in small muted text.
    // Both boxes are read in one frame: a sheet still sliding in would move one
    // between two separate reads.
    const gap = await allows.evaluate(
      (line, selectEl) => {
        return (
          line.getBoundingClientRect().top -
          selectEl!.getBoundingClientRect().bottom
        );
      },
      await role.elementHandle(),
    );
    expect(gap).toBeGreaterThanOrEqual(-1);
    const style = await allows.evaluate((el) => {
      const s = getComputedStyle(el);
      return { size: parseFloat(s.fontSize), color: s.color };
    });
    const field = await role.evaluate((el) => {
      const s = getComputedStyle(el);
      return { size: parseFloat(s.fontSize), color: s.color };
    });
    expect(style.size).toBeLessThan(field.size);
    expect(style.color).not.toBe(field.color);
    await shot(page, testInfo, "give-role-allows");
  } finally {
    await dropRole(name);
  }
});

test("Confirm Assign a role lists up to six permissions, and over six the first five then and N more as a link to the role's page", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const six = `Six ${t}`;
  const seven = `Seven ${t}`;
  // In the order the role's page lists them.
  const permissions = [
    ["invite-and-import-members", "Invite and import members"],
    ["edit-member-details", "Edit member details"],
    ["manage-the-roster", "Manage the roster"],
    ["change-a-members-status", "Change a member's status"],
    ["remove-members", "Remove members"],
    ["delete-an-account", "Delete an account"],
    ["force-a-password-reset", "Force a password reset"],
  ] as const;
  await makeRole(
    six,
    permissions.slice(0, 6).map(([key]) => key),
  );
  const sevenId = await makeRole(
    seven,
    permissions.map(([key]) => key),
  );
  try {
    await openGiveRole(page);
    const role = dialog(page).getByLabel("Role", { exact: true });

    await role.selectOption({ label: six });
    await expect(
      dialog(page).getByText(
        permissions
          .slice(0, 6)
          .map(([, label]) => label)
          .join(", "),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(dialog(page).getByText(/\band \d+ more\b/)).toHaveCount(0);

    await role.selectOption({ label: seven });
    const five = permissions
      .slice(0, 5)
      .map(([, label]) => label)
      .join(", ");
    await expect(dialog(page).getByText(five)).toBeVisible();
    await expect(dialog(page).getByText("Delete an account")).toHaveCount(0);
    await expect(dialog(page).getByText("Force a password reset")).toHaveCount(
      0,
    );
    const more = dialog(page).getByRole("link", {
      name: "and 2 more",
      exact: true,
    });
    await expect(more).toBeVisible();
    await expect(more).toHaveAttribute("href", `/permissions/roles/${sevenId}`);
    await click(more);
    await expect(page).toHaveURL(new RegExp(`/permissions/roles/${sevenId}$`));
    await expect(
      page.getByRole("heading", { name: seven }).first(),
    ).toBeVisible();
  } finally {
    await dropRole(six);
    await dropRole(seven);
  }
});

test("Confirm Assign a role shows nothing under the Role select for a role that allows nothing", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  const name = `Nothing ${tag()}`;
  await getDb().insert(roles).values({ name });
  try {
    await openGiveRole(page);
    const role = dialog(page).getByLabel("Role", { exact: true });
    await expect(role).toBeVisible();
    const before = await dialog(page).innerText();
    await role.selectOption({ label: name });
    await expect(role).toHaveValue(/.+/);
    await expect(dialog(page).getByText(/\band \d+ more\b/)).toHaveCount(0);
    expect(await dialog(page).innerText()).toBe(before);
  } finally {
    await dropRole(name);
  }
});
