import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { grants, rolePermissions, roles } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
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
import { LAST_TERM, THIS_TERM, main, makeMember, tag } from "./roster-helpers";

// Groups, positions and the executive board, screens. Making a group, adding
// positions, assigning holders on Assign positions, the empty-positions
// warning and deleting a position. Marking a group as the executive board and
// who is an officer are tested in groups-and-positions.test.ts (Vitest): every
// spec shares one seeded database whose executive board other specs rely on,
// so the browser only opens that confirmation and cancels it. The switched-off
// server is in groups-and-positions.switches-off.spec.ts.
//
// SHARED STATE: each test makes its own group (named with a random tag), its
// own positions and members, and deletes its group at the end.
//
// Assumed from the design: Groups and positions is /groups; Assign positions is
// /groups/assign; the current term is Fall 2026. In Assign positions each
// position's picker is a combobox whose name contains the position's name, and
// its results are options named by the member's name. The dialogs are
// dialogs (or alert dialogs) with the buttons named in the design.

needsDatabase();

const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog")).first();

async function createGroup(page: Page, name: string) {
  await page.goto("/groups");
  await click(
    main(page)
      .getByRole("button", { name: "New group" })
      .or(main(page).getByRole("link", { name: "New group" }))
      .first(),
  );
  await dialog(page).getByLabel("Name").fill(name);
  await click(dialog(page).getByRole("button", { name: "Create group" }));
  await expect(dialog(page)).toBeHidden();
}

async function openGroup(page: Page, name: string) {
  await page.goto("/groups");
  await click(
    main(page)
      .getByRole("link", { name: new RegExp(name) })
      .first(),
  );
  await expect(
    page
      .getByRole("heading", { name, level: 1 })
      .or(page.getByRole("heading", { name }))
      .first(),
  ).toBeVisible();
  return page.url();
}

async function addPosition(page: Page, groupUrl: string, name: string) {
  await page.goto(groupUrl);
  await click(page.getByRole("button", { name: "New position" }).first());
  await dialog(page).getByLabel("Name").fill(name);
  await click(dialog(page).getByRole("button", { name: "Add position" }));
  await expect(dialog(page)).toBeHidden();
}

/** A group with the named positions; returns the group page's address. */
async function groupWith(page: Page, name: string, positionNames: string[]) {
  await createGroup(page, name);
  const url = await openGroup(page, name);
  for (const p of positionNames) await addPosition(page, url, p);
  await page.goto(url);
  return url;
}

async function deleteGroup(page: Page, groupUrl: string) {
  await page.goto(groupUrl);
  await click(page.getByRole("button", { name: /^Delete group/ }).first());
  await click(dialog(page).getByRole("button", { name: "Delete group" }));
  await expect(dialog(page)).toBeHidden();
}

async function positionId(name: string) {
  const { rows } = await getDb().$client.query(
    "select id from positions where name = $1",
    [name],
  );
  return rows[0].id as string;
}

/** Picks a member for a position on Assign positions, however the picker is laid out. */
async function pick(page: Page, position: string, lastName: string) {
  const field = page.getByRole("combobox", { name: new RegExp(position) });
  await click(field);
  await page.keyboard.type(lastName);
  await click(page.getByRole("option", { name: new RegExp(lastName) }).first());
  const done = page.getByRole("button", { name: "Done" });
  if (isPhone(page) && (await done.isVisible())) await click(done);
  else await page.keyboard.press("Escape");
  await expect(main(page).getByText(lastName).first()).toBeVisible();
}

test("Confirm an admin who makes a group and adds positions President and Treasurer sees the group list its positions, and the group form has no way to put it inside another group", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const name = `Board ${tag()}`;
  await page.goto("/groups");
  await expect(
    page.getByRole("heading", { name: "Groups and positions" }).first(),
  ).toBeVisible();
  await click(
    main(page)
      .getByRole("button", { name: "New group" })
      .or(main(page).getByRole("link", { name: "New group" }))
      .first(),
  );
  const form = dialog(page);
  await expect(form.getByLabel("Name")).toBeVisible();
  const formText = (await form.innerText()).toLowerCase();
  expect(formText, "no field to put a group inside another").not.toMatch(
    /inside|parent|belongs to|part of/,
  );
  await form.getByLabel("Name").fill(name);
  await click(form.getByRole("button", { name: "Create group" }));
  await expect(form).toBeHidden();

  const url = await openGroup(page, name);
  await addPosition(page, url, "President");
  await addPosition(page, url, "Treasurer");
  await page.goto(url);
  const m = main(page);
  await expect(m.getByText("President").first()).toBeVisible();
  await expect(m.getByText("Treasurer").first()).toBeVisible();
  await expect(m.getByText("No one this term")).toHaveCount(2);
  await shot(page, testInfo, "group-lists-its-positions");

  await page.goto("/groups");
  await expect(
    m.getByRole("link", { name: new RegExp(`${name}.*2 positions`) }),
  ).toBeVisible();
  await deleteGroup(page, url);
});

test("Confirm filling several positions on Assign positions and saving gives each its holders, and the picker offers only people already in HQ, with no way to invite someone new", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const [a, b, c] = [
    await makeMember({ lastName: `Aa${t}`, signIn: true }),
    await makeMember({ lastName: `Bb${t}`, signIn: true }),
    await makeMember({ lastName: `Cc${t}`, signIn: true }),
  ];
  const name = `Fill ${t}`;
  const [p1, p2] = [`Lead ${t}`, `Deputy ${t}`];
  const url = await groupWith(page, name, [p1, p2]);

  await page.goto("/groups/assign");
  await expect(
    page.getByRole("heading", { name: "Assign positions" }).first(),
  ).toBeVisible();
  await expect(main(page).getByText(name).first()).toBeVisible();

  // Someone who isn't in HQ isn't offered, and there's no way to invite.
  const nobody = `Zzq${t}`;
  await click(page.getByRole("combobox", { name: new RegExp(p1) }));
  await page.keyboard.type(nobody);
  await expect(page.getByText(`No members match "${nobody}".`)).toBeVisible();
  await expect(
    page.getByText("Someone new joins through Membership first."),
  ).toBeVisible();
  await expect(page.getByText(/Invite someone new/i)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /invite/i })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await pick(page, p1, a.lastName);
  await pick(page, p2, b.lastName);
  await pick(page, p2, c.lastName);
  await click(page.getByRole("button", { name: "Save positions" }));
  await expect(page.getByText("Saved.")).toBeVisible();
  await shot(page, testInfo, "positions-assigned");

  await page.goto(url);
  const m = main(page);
  const lead = m.getByRole("link", { name: new RegExp(p1) });
  await expect(lead).toContainText(a.lastName);
  const deputy = m.getByRole("link", { name: new RegExp(p2) });
  await expect(deputy).toContainText(b.lastName);
  await expect(deputy).toContainText(c.lastName);

  // They hold it this term only: next term's box on the position's page is empty.
  await click(deputy);
  await expect(m.getByText(b.lastName).first()).toBeVisible();
  await expect(m.getByText(c.lastName).first()).toBeVisible();
  await expect(
    m.getByText("No one holds this position in Spring 2027."),
  ).toBeVisible();

  await deleteGroup(page, url);
});

test("Confirm positions with nobody this term get a warning on Groups and positions naming them with a Fill them link, and it goes once they're filled", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const holder = await makeMember({ lastName: `Dd${t}`, signIn: true });
  const position = `Treasurer ${t}`;
  const url = await groupWith(page, `Warn ${t}`, [position]);

  await page.goto("/groups");
  const m = main(page);
  // The banner names at most two positions and says "and N more", so with
  // other tests' empty positions about, this one may not be named: check the
  // banner and its link, and after filling that it doesn't name this one.
  const banner = m.getByRole("status").filter({ hasText: "nobody this term" });
  await expect(banner.first()).toBeVisible();
  await expect(
    m.getByRole("link", { name: "Fill them" }).first(),
  ).toBeVisible();
  await shot(page, testInfo, "empty-positions-warning");

  await click(m.getByRole("link", { name: "Fill them" }).first());
  await expect(page).toHaveURL(/\/groups\/assign/);
  await pick(page, position, holder.lastName);
  await click(page.getByRole("button", { name: "Save positions" }));
  await expect(page.getByText("Saved.")).toBeVisible();

  await page.goto("/groups");
  await expect(m.getByText(position)).toHaveCount(0);
  await expect(banner.filter({ hasText: position })).toHaveCount(0);
  await deleteGroup(page, url);
});

test("Confirm the Testers group is listed in Groups and positions, and a member is added to one of its positions and removed again like in any other group", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const tester = await makeMember({ lastName: `Ee${t}`, signIn: true });
  const position = `Early ${t}`;
  await page.goto("/groups");
  await expect(
    main(page).getByRole("link", { name: /^Testers/ }),
  ).toBeVisible();
  const url = await openGroup(page, "Testers");
  await addPosition(page, url, position);

  await page.goto("/groups/assign");
  await pick(page, position, tester.lastName);
  await click(page.getByRole("button", { name: "Save positions" }));
  await expect(page.getByText("Saved.")).toBeVisible();

  await page.goto(url);
  const row = main(page).getByRole("link", { name: new RegExp(position) });
  await expect(row).toContainText(tester.lastName);
  await shot(page, testInfo, "tester-added");

  await click(row);
  await click(
    page.getByRole("button", {
      name: new RegExp(`^Remove .*${tester.lastName}`),
    }),
  );
  await click(dialog(page).getByRole("button", { name: "Remove" }));
  await expect(dialog(page)).toBeHidden();
  await page.goto(url);
  await expect(
    main(page).getByRole("link", { name: new RegExp(position) }),
  ).toContainText("No one this term");

  await click(main(page).getByRole("link", { name: new RegExp(position) }));
  await click(page.getByRole("button", { name: /^Delete position/ }).first());
  await click(dialog(page).getByRole("button", { name: "Delete position" }));
  await expect(dialog(page)).toBeHidden();
});

test("Confirm deleting a position with holders says what changes first, holders and grants, and past terms keep their record of it", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const [now, past] = [
    await makeMember({ lastName: `Ff${t}`, signIn: true }),
    await makeMember({ lastName: `Gg${t}`, signIn: true }),
  ];
  const position = `Auditor ${t}`;
  const url = await groupWith(page, `Doomed ${t}`, [position]);
  const id = await positionId(position);
  const db = getDb();
  await db.$client.query(
    "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3), ($1, $4, $5)",
    [id, now.id, THIS_TERM, past.id, LAST_TERM],
  );
  const [role] = await db
    .insert(roles)
    .values({ name: `Auditor money ${t}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "manage-the-roster" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, positionId: id });

  await page.goto(url);
  await click(main(page).getByRole("link", { name: new RegExp(position) }));
  await click(page.getByRole("button", { name: /^Delete position/ }).first());
  const confirm = dialog(page);
  await expect(confirm).toContainText(`Delete ${position}?`);
  await expect(confirm).toContainText(/1 holder/);
  await expect(confirm).toContainText(now.lastName);
  await expect(confirm).toContainText(/1 grant/);
  await expect(confirm).toContainText(`Auditor money ${t}`);
  await expect(confirm).toContainText(/Past terms.*keep/);
  await shot(page, testInfo, "delete-position-says-what-changes");

  // Cancelling deletes nothing.
  await click(confirm.getByRole("button", { name: "Cancel" }));
  await expect(confirm).toBeHidden();
  const count = async () =>
    Number(
      (
        await db.$client.query(
          "select count(*) from position_holders where position_id = $1",
          [id],
        )
      ).rows[0].count,
    );
  expect(await count()).toBe(2);

  await click(page.getByRole("button", { name: /^Delete position/ }).first());
  await click(dialog(page).getByRole("button", { name: "Delete position" }));
  await expect(dialog(page)).toBeHidden();

  await page.goto(url);
  await expect(main(page).getByText(position)).toHaveCount(0);
  const kept = await db.$client.query(
    `select p.name from position_holders h join positions p on p.id = h.position_id
      where h.position_id = $1 and h.term_id = $2 and h.member_id = $3`,
    [id, LAST_TERM, past.id],
  );
  expect(kept.rows).toEqual([{ name: position }]);
  await deleteGroup(page, url);
});

test("Confirm marking a group as the executive board shows who stops and who starts being an officer before it saves, and cancelling changes nothing", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const name = `Candidate ${t}`;
  const url = await groupWith(page, name, [`Lead ${t}`]);

  await click(page.getByRole("button", { name: "Edit group" }).first());
  const form = dialog(page);
  await form.getByLabel("This is the executive board").check();
  await click(form.getByRole("button", { name: "Save changes" }));
  const confirm = dialog(page);
  await expect(confirm).toContainText(`Make ${name} the executive board?`);
  await expect(confirm).toContainText(
    "Officers are whoever holds an executive board position this term.",
  );
  await expect(confirm).toContainText(/stop being officers/);
  await expect(confirm).toContainText(/become officers/);
  await shot(page, testInfo, "change-executive-board-preview");
  await click(confirm.getByRole("button", { name: "Cancel" }));

  await page.goto("/groups");
  const exec = main(page).getByRole("link", { name: /Executive Board/ });
  await expect(exec).toContainText("Executive board");
  await expect(
    main(page).getByRole("link", { name: new RegExp(name) }),
  ).not.toContainText("Executive board");
  await deleteGroup(page, url);
});

test("Confirm Groups and positions is in the Officer group of the menu for someone who can manage groups, and a member without the permission has no entry and is refused its address", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/");
  const menu = await openMenu(page);
  await expectMenuOrder(page, menu, [
    heading("Officer"),
    link("Groups and positions"),
  ]);
  await expect(menu.getByText("Admin", { exact: true }).first()).toBeVisible();
  await shot(page, testInfo, "menu-officer-group");

  await context.clearCookies();
  await signIn(context, SEEDED.plain);
  await page.goto("/");
  const plainMenu = await openMenu(page);
  await expect(
    plainMenu.getByRole("link", { name: "Groups and positions" }),
  ).toHaveCount(0);
  const res = await page.goto("/groups");
  const text = (await page.locator("body").innerText()).toLowerCase();
  const refused =
    [403, 404].includes(res?.status() ?? 0) ||
    /not found|don.t have permission|no permission/.test(text);
  expect(refused, "/groups refuses this member").toBe(true);
  await expect(page.getByRole("button", { name: "New group" })).toHaveCount(0);
});
