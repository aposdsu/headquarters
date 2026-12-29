import type { Page, TestInfo } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { grants, rolePermissions, roles } from "../../server/db/schema.ts";
import { shortDate } from "../../lib/term-dates.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { seedGroups, seedTerms } from "../../server/db/seed.ts";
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
import { answerDiscard, expectNoDialog } from "./discard-helpers";
import { holdChapterSettings } from "./chapter-settings-helpers";
import { LAST_TERM, THIS_TERM, main, makeMember, tag } from "./roster-helpers";
import { seededTerms } from "./seeded-terms-helpers";
import { expectUnderlined } from "./link-underline-helpers";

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

// The seed moves the current term's last day (and, once it has to, next term) so
// that term covers today.
const monthDay = (iso: string) => shortDate(iso).replace(/, \d+$/, "");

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
  const t = tag();
  const name = `Board ${t}`;
  // Tagged: the database is shared, and other tests look a position up by name.
  const [president, treasurer] = [`President ${t}`, `Treasurer ${t}`];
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
  await addPosition(page, url, president);
  await addPosition(page, url, treasurer);
  await page.goto(url);
  const m = main(page);
  await expect(m.getByText(president).first()).toBeVisible();
  await expect(m.getByText(treasurer).first()).toBeVisible();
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
  const position = `Bookkeeper ${t}`;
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

test("Confirm marking a group as the executive board shows who stops and who starts being an officer before it saves, and cancelling changes nothing, and Escape there on a new group asks before dropping it", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const name = `Candidate ${t}`;

  // A new group's form is behind the confirmation, so closing there asks.
  const fresh = `Newcomers ${t}`;
  await page.goto("/groups");
  await click(
    main(page)
      .getByRole("button", { name: "New group" })
      .or(main(page).getByRole("link", { name: "New group" }))
      .first(),
  );
  const draft = dialog(page);
  const draftName = draft.getByLabel("Name");
  const board = draft.getByLabel("This is the executive board");
  const question = draft.getByText(`Make ${fresh} the executive board?`);
  await draftName.fill(fresh);
  await board.check();
  await click(draft.getByRole("button", { name: "Create group" }));
  await expect(question).toBeVisible();
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Keep editing");
  await expect(question).toBeVisible();
  // Its Cancel still goes back to the form, which still asks.
  await click(draft.getByRole("button", { name: "Cancel" }));
  await expect(draftName).toHaveValue(fresh);
  await expect(board).toBeChecked();
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);
  await expect(
    main(page).getByRole("link", { name: new RegExp(fresh) }),
  ).toHaveCount(0);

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

// Next term's holders and a position's chapter Google account, on the
// position's page. Assumptions: next term is Spring 2027 (seeded; this term is
// Fall 2026); the next term's box is the second "Add holders" control on the
// page; a member who holds the position this term but has no permission to
// manage groups opens the page by its address and sees the account read only
// (no "Change", "Set an account" or "Remove account"); the chapter's Google
// Workspace domain is example.org.

async function openPosition(page: Page, groupUrl: string, name: string) {
  await page.goto(groupUrl);
  await click(main(page).getByRole("link", { name: new RegExp(name) }));
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  return page.url();
}

/** Sets the domain and holds it there; call what it returns when done. */
async function workspaceDomain(testInfo: TestInfo) {
  const release = await holdChapterSettings(testInfo, "shared");
  await getDb().$client.query(
    "insert into chapter_settings (name, value) values ('workspaceDomain', 'example.org') on conflict (name) do nothing",
  );
  return release;
}

test("Confirm an admin adds a member to a position's next term holders from its page and they are listed there, with next term's holders told they get the permissions when the hand-over is done or on its first day", async ({
  context,
  page,
}, testInfo) => {
  const { spring2027 } = await seededTerms();
  await signIn(context, SEEDED.admin);
  const t = tag();
  const early = await makeMember({ lastName: `Ee${t}`, signIn: true });
  const position = `Leadership Chair ${t}`;
  const url = await groupWith(page, `Next ${t}`, [position]);
  await openPosition(page, url, position);

  await expect(
    page.getByRole("heading", { name: /Spring 2027 holders/ }),
  ).toBeVisible();
  await expect(
    page.getByText(
      `They get the position's permissions when the hand-over is done, or on ${monthDay(spring2027.startsOn)}.`,
    ),
  ).toBeVisible();
  await expect(
    page.getByText("No one holds this position in Spring 2027."),
  ).toBeVisible();

  const addHolders = page.getByRole("button", { name: "Add holders" }).last();
  const picker = dialog(page);
  const choose = async () => {
    await picker.getByRole("combobox").fill(early.lastName);
    await click(
      picker.getByRole("option", { name: new RegExp(early.lastName) }),
    );
  };

  // With nobody chosen there's nothing to ask about.
  await click(addHolders);
  await expect(picker).toContainText("Add holders for Spring 2027");
  await page.keyboard.press("Escape");
  await expectNoDialog(page);

  await click(addHolders);
  await choose();
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Keep editing");
  await expect(picker.getByRole("combobox")).toBeFocused();
  await expect(
    picker.getByRole("button", { name: "Add 1 holder" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);

  await click(addHolders);
  await choose();
  await click(picker.getByRole("button", { name: "Add 1 holder" }));
  await expect(picker).toBeHidden();

  // The hand-over box names the incoming holder too, so look for the row
  // with its remove button in the next term's holders.
  await expect(
    main(page).getByRole("button", {
      name: new RegExp(`^Remove .*${early.lastName}`),
    }),
  ).toBeVisible();
  await expect(
    page.getByText("No one holds this position in Spring 2027."),
  ).toHaveCount(0);
  // This term still has no holder.
  await expect(
    page.getByText("No one holds this position in Fall 2026."),
  ).toBeVisible();
  await shot(page, testInfo, "next-term-holders-added");
  await deleteGroup(page, url);
});

test("Confirm an admin sets a position's chapter Google account, an address outside the chapter's domain is refused with the error, and removing it asks first", async ({
  context,
  page,
}, testInfo) => {
  const release = await workspaceDomain(testInfo);
  await signIn(context, SEEDED.admin);
  const t = tag();
  const position = `Historian ${t}`;
  const url = await groupWith(page, `Account ${t}`, [position]);
  await openPosition(page, url, position);

  await expect(
    page.getByRole("heading", { name: "Position account" }),
  ).toBeVisible();
  await expect(
    page.getByText("No chapter Google account for this position."),
  ).toBeVisible();

  await click(page.getByRole("button", { name: "Set an account" }));
  const form = dialog(page);
  await expect(form).toContainText("Position account");
  await form.getByLabel("Chapter Google account").fill(`h${t}@gmail.com`);
  await click(form.getByRole("button", { name: "Save" }));
  await expect(form).toContainText(
    "Use an @example.org address. Accounts outside the chapter's Google Workspace don't work here.",
  );
  await shot(page, testInfo, "position-account-outside-domain");

  await form.getByLabel("Chapter Google account").fill(`h${t}@example.org`);
  await click(form.getByRole("button", { name: "Save" }));
  await expect(form).toBeHidden();
  await expect(main(page).getByText(`h${t}@example.org`)).toBeVisible();
  await shot(page, testInfo, "position-account-saved");

  await page.reload();
  await expect(main(page).getByText(`h${t}@example.org`)).toBeVisible();

  await click(page.getByRole("button", { name: "Change" }));
  await click(dialog(page).getByRole("button", { name: "Remove account" }));
  const confirm = dialog(page);
  await expect(confirm).toContainText("Remove the position account?");
  await click(confirm.getByRole("button", { name: "Cancel" }));
  await expect(main(page).getByText(`h${t}@example.org`)).toBeVisible();

  await click(page.getByRole("button", { name: "Change" }));
  await click(dialog(page).getByRole("button", { name: "Remove account" }));
  await click(dialog(page).getByRole("button", { name: "Remove account" }));
  await expect(page.getByText("Position account removed.")).toBeVisible();
  await expect(
    page.getByText("No chapter Google account for this position."),
  ).toBeVisible();
  await deleteGroup(page, url);
  await release();
});

test("Confirm a holder of the position without permission to manage groups sees its chapter Google account read only", async ({
  context,
  page,
}, testInfo) => {
  const release = await workspaceDomain(testInfo);
  await signIn(context, SEEDED.admin);
  const t = tag();
  const holder = await makeMember({ lastName: `Hh${t}`, signIn: true });
  const position = `Secretary ${t}`;
  const url = await groupWith(page, `Shared ${t}`, [position]);
  const id = await positionId(position);
  await getDb().$client.query(
    "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
    [id, holder.id, THIS_TERM],
  );
  await getDb().$client.query(
    "update positions set account_email = $2 where id = $1",
    [id, `s${t}@example.org`],
  );
  const groupId = (
    await getDb().$client.query(
      "select group_id from positions where id = $1",
      [id],
    )
  ).rows[0].group_id as string;

  await context.clearCookies();
  await signIn(context, holder.email);
  await page.goto(`/groups/${groupId}/positions/${id}`);
  await expect(main(page).getByText(`s${t}@example.org`)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Copy address" }),
  ).toBeVisible();
  for (const name of ["Change", "Set an account", "Remove account"]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }
  await shot(page, testInfo, "position-account-read-only");

  await context.clearCookies();
  await signIn(context, SEEDED.admin);
  await deleteGroup(page, url);
  await release();
});

// The Positions box on a member's profile (/profile for their own) and the
// read-only position page it leads to. The box is the region named
// "Positions"; next term is Spring 2027. These tests write their own group,
// positions and holders straight to the database and remove them at the end.

const NEXT_TERM = seedTerms.spring2027.id;
const nextLabel = async () =>
  `Spring 2027, from ${monthDay((await seededTerms()).spring2027.startsOn)}`;

const insertId = async (sql: string, values: unknown[]) =>
  (await getDb().$client.query(`${sql} returning id`, values)).rows[0]
    .id as string;

/** A group of its own whose positions are held as listed. */
async function heldGroup(
  name: string,
  held: { position: string; memberId: string; termId: string }[],
) {
  const db = getDb().$client;
  const groupId = await insertId("insert into groups (name) values ($1)", [
    name,
  ]);
  const hrefs: string[] = [];
  const ids: string[] = [];
  for (const h of held) {
    const id = await insertId(
      "insert into positions (group_id, name) values ($1, $2)",
      [groupId, h.position],
    );
    await db.query(
      "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
      [id, h.memberId, h.termId],
    );
    ids.push(id);
    hrefs.push(`/groups/${groupId}/positions/${id}`);
  }
  const remove = async () => {
    for (const table of ["position_holders", "grants"]) {
      await db.query(`delete from ${table} where position_id = any($1)`, [ids]);
    }
    await db.query("delete from positions where group_id = $1", [groupId]);
    await db.query("delete from groups where id = $1", [groupId]);
  };
  return { groupId, ids, hrefs, remove };
}

const positionsBox = (page: Page) =>
  main(page).getByRole("region", { name: "Positions" });

test("Confirm a holder's own profile links this term's position to its page with a chevron, and lists next term's after it with its group, term and first day, linking the same way", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const holder = await makeMember({ lastName: `Ii${t}`, signIn: true });
  // Named so that sorting by name alone would put next term's first.
  const [now, next] = [`Zed ${t}`, `Abe ${t}`];
  const group = `Own ${t}`;
  const made = await heldGroup(group, [
    { position: now, memberId: holder.id, termId: THIS_TERM },
    { position: next, memberId: holder.id, termId: NEXT_TERM },
  ]);
  await signIn(context, holder.email);
  await page.goto("/profile");

  const box = positionsBox(page);
  await expect(box.getByRole("listitem")).toHaveText([
    new RegExp(`${now}.*${group} · Fall 2026`),
    new RegExp(`${next}.*${group} · ${await nextLabel()}`),
  ]);
  for (const [i, name] of [now, next].entries()) {
    const row = box.getByRole("link", { name: new RegExp(name) });
    await expect(row).toHaveAttribute("href", made.hrefs[i]!);
    // The chevron.
    await expect(row.locator("svg")).toHaveCount(1);
  }
  await shot(page, testInfo, "own-profile-position-links");

  await click(box.getByRole("link", { name: new RegExp(next) }));
  await expect(
    page.getByRole("heading", { name: next, level: 1 }),
  ).toBeVisible();
  await made.remove();
});

test("Confirm a holder reads their position's page with every box and nothing to change it, the group as plain text, role rows without a chevron, a way back to Your profile, and no Groups and positions in their menu", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const holder = await makeMember({ lastName: `Jj${t}`, signIn: true });
  const [position, group, roleName] = [`Scribe ${t}`, `Read ${t}`, `Ink ${t}`];
  const made = await heldGroup(group, [
    { position, memberId: holder.id, termId: THIS_TERM },
  ]);
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: roleName })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "edit-all-calendars" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, positionId: made.ids[0]! });

  await signIn(context, holder.email);
  await page.goto("/");
  const menu = await openMenu(page);
  await expect(
    menu.getByRole("link", { name: "Groups and positions" }),
  ).toHaveCount(0);

  await page.goto("/profile");
  await click(
    positionsBox(page).getByRole("link", { name: new RegExp(position) }),
  );
  const m = main(page);
  await expect(
    page.getByRole("heading", { name: position, level: 1 }),
  ).toBeVisible();
  for (const box of [
    "Fall 2026 holders",
    "Spring 2027 holders",
    "Position account",
    "What this position can do",
  ]) {
    await expect(page.getByRole("heading", { name: box })).toBeVisible();
  }
  for (const name of [
    /^Remove/,
    "Add holders",
    "Complete it for them",
    "Rename",
    /^Move/,
    /^Delete position/,
  ]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }
  await expect(m.getByText(group).first()).toBeVisible();
  await expect(m.getByRole("link", { name: group })).toHaveCount(0);
  const roleRow = m.getByRole("listitem").filter({ hasText: roleName });
  await expect(roleRow).toBeVisible();
  await expect(roleRow.getByRole("link")).toHaveCount(0);
  await expect(roleRow.locator("svg")).toHaveCount(0);
  await shot(page, testInfo, "holder-reads-position-page");

  await click(page.getByRole("link", { name: "Your profile" }));
  await expect(page).toHaveURL(new RegExp(`/(profile|members/${holder.id})$`));
  await made.remove();
});

test("Confirm another member's profile shows their positions as plain rows to someone who can't manage groups and positions, and as links to each position's page to someone who can", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const holder = await makeMember({ lastName: `Kk${t}`, signIn: true });
  const viewer = await makeMember({ lastName: `Ll${t}`, signIn: true });
  const names = [`Warden ${t}`, `Porter ${t}`];
  const made = await heldGroup(`Others ${t}`, [
    { position: names[0]!, memberId: holder.id, termId: THIS_TERM },
    { position: names[1]!, memberId: holder.id, termId: NEXT_TERM },
  ]);

  await signIn(context, viewer.email);
  await page.goto(`/members/${holder.id}`);
  const box = positionsBox(page);
  await expect(box.getByRole("listitem")).toHaveText([
    new RegExp(names[0]!),
    new RegExp(`${names[1]}.*${await nextLabel()}`),
  ]);
  await expect(box.getByRole("link")).toHaveCount(0);
  await shot(page, testInfo, "other-profile-plain-rows");

  await context.clearCookies();
  await signIn(context, SEEDED.admin);
  await page.goto(`/members/${holder.id}`);
  for (const [i, name] of names.entries()) {
    await expect(
      box.getByRole("link", { name: new RegExp(name) }),
    ).toHaveAttribute("href", made.hrefs[i]!);
  }
  await shot(page, testInfo, "other-profile-manager-links");
  await made.remove();
});

test("Confirm a profile has a Positions box for a position held only next term, and none for a member with no position this term or next", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const incoming = await makeMember({ lastName: `Mm${t}`, signIn: true });
  const former = await makeMember({ lastName: `Nn${t}`, signIn: true });
  const made = await heldGroup(`Box ${t}`, [
    { position: `Coming ${t}`, memberId: incoming.id, termId: NEXT_TERM },
    { position: `Gone ${t}`, memberId: former.id, termId: LAST_TERM },
  ]);

  await signIn(context, incoming.email);
  await page.goto("/profile");
  await expect(
    positionsBox(page).getByRole("link", { name: new RegExp(`Coming ${t}`) }),
  ).toBeVisible();

  await context.clearCookies();
  await signIn(context, former.email);
  await page.goto("/profile");
  await expect(
    page.getByRole("heading", { name: new RegExp(former.lastName), level: 1 }),
  ).toBeVisible();
  await expect(positionsBox(page)).toHaveCount(0);
  await shot(page, testInfo, "no-positions-box");
  await made.remove();
});

test("Confirm removing a holder says what they lose this term, or that nothing changes this term for next term's, and cancelling keeps them", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const [now, next] = [
    await makeMember({ lastName: `Hn${t}` }),
    await makeMember({ lastName: `Hx${t}` }),
  ];
  const position = `Steward ${t}`;
  const url = await groupWith(page, `Holders ${t}`, [position]);
  const id = await positionId(position);
  await getDb().$client.query(
    "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3), ($1, $4, $5)",
    [id, now.id, THIS_TERM, next.id, seedTerms.spring2027.id],
  );
  await openPosition(page, url, position);

  const asks = async (lastName: string, description: string) => {
    const name = `Pat ${lastName}`;
    await click(page.getByRole("button", { name: `Remove ${name}` }));
    const confirm = dialog(page);
    await expect(
      confirm.getByText(`Remove ${name} from ${position}?`),
    ).toBeVisible();
    await expect(confirm.getByText(description)).toBeVisible();
    await shot(page, testInfo, `remove-holder-${lastName.slice(0, 2)}`);
    await click(confirm.getByRole("button", { name: "Cancel" }));
    await expect(confirm).toBeHidden();
  };
  await asks(
    now.lastName,
    `They lose what ${position} gives them now. Their profile still shows they held it in Fall 2026, with the dates, unless they were added by mistake.`,
  );
  await asks(
    next.lastName,
    `They won't hold ${position} in Spring 2027. Nothing changes this term.`,
  );
  const { rows } = await getDb().$client.query(
    "select member_id from position_holders where position_id = $1",
    [id],
  );
  expect(rows).toHaveLength(2);
  await deleteGroup(page, url);
});

test("Confirm taking someone off this term's holders leaves the dates on their profile's timeline and the position's page, unless they were added by mistake", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const [held, mistake] = [
    await makeMember({ lastName: `Kp${t}` }),
    await makeMember({ lastName: `Ms${t}` }),
  ];
  const position = `Warden ${t}`;
  const url = await groupWith(page, `Kept ${t}`, [position]);
  const id = await positionId(position);
  const db = getDb();
  const { timeZone } = await getChapterSettings(db);
  const today = chapterToday(timeZone);
  const from = "2026-10-02";
  await db.$client.query(
    "insert into position_holders (position_id, member_id, term_id, held_from) values ($1, $2, $4, $5), ($1, $3, $4, $5)",
    [id, held.id, mistake.id, THIS_TERM, from],
  );
  // The year is said once when both days are in it.
  const start = today.startsWith("2026") ? "Oct 2" : "Oct 2, 2026";
  const dates = `${start} to ${shortDate(today)}`;
  const positionUrl = await openPosition(page, url, position);

  const takeOff = async (lastName: string, byMistake: boolean) => {
    await click(page.getByRole("button", { name: `Remove Pat ${lastName}` }));
    const confirm = dialog(page);
    const box = confirm.getByRole("checkbox", {
      name: "They were added by mistake",
    });
    await expect(box).not.toBeChecked();
    if (byMistake) await click(box);
    await click(confirm.getByRole("button", { name: "Remove" }));
    await expect(confirm).toBeHidden();
  };
  await takeOff(held.lastName, false);
  await takeOff(mistake.lastName, true);

  await page.goto(positionUrl);
  await expect(main(page)).toContainText(`Pat ${held.lastName}`);
  await expect(main(page)).toContainText(dates);
  await expect(main(page)).not.toContainText(mistake.lastName);
  await shot(page, testInfo, "position-page-ended-holder");

  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  await page.goto(`/members/${held.id}`);
  await expect(timeline).toContainText(position);
  await expect(timeline).toContainText(dates);
  await shot(page, testInfo, "timeline-ended-holding");

  await page.goto(`/members/${mistake.id}`);
  await expect(timeline).toContainText("Joined the chapter");
  await expect(timeline).not.toContainText(position);

  await page.goto(positionUrl);
  await expect(main(page)).toContainText(`No longer holds it · ${dates}`);
  // Written straight to the table, which keeps the record as putting them
  // back on a later day does.
  await db.$client.query(
    "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
    [id, held.id, THIS_TERM],
  );
  await page.reload();
  await expect(main(page)).toContainText(`Held it · ${dates}`);
  await expect(main(page)).not.toContainText("No longer holds it");
  await click(
    page.getByRole("button", {
      name: `Remove the record of Pat ${held.lastName}`,
    }),
  );
  await click(dialog(page).getByRole("button", { name: "Remove" }));
  await expect(dialog(page)).toBeHidden();
  await expect(main(page)).not.toContainText(dates);
  await deleteGroup(page, url);
});

test("Confirm Assign positions asks before an unsaved choice is left behind by changing the term or cancelling, and changes term at once with nothing changed", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const person = await makeMember({ lastName: `Uu${t}`, signIn: true });
  const position = `Scribe ${t}`;
  const url = await groupWith(page, `Unsaved ${t}`, [position]);
  const id = await positionId(position);

  await page.goto("/groups/assign");
  const term = page.getByRole("combobox", { name: "Term", exact: true });
  const chooseTerm = async (name: string) => {
    await click(term);
    await click(page.getByRole("option", { name, exact: true }));
  };
  const chosen = main(page).getByRole("button", {
    name: `Remove Pat ${person.lastName}`,
  });
  const leave = page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .filter({ hasText: "Leave without saving?" });
  const keepEditing = async () => {
    await expect(leave).toContainText("Your changes won't be saved.");
    await expect(leave.getByRole("button", { name: "Leave" })).toBeVisible();
    await click(leave.getByRole("button", { name: "Keep editing" }));
    await expect(leave).toBeHidden();
    await expect(term).toContainText("Fall 2026");
    await expect(chosen).toBeVisible();
  };

  // Nothing changed: the other term opens straight away.
  await chooseTerm("Spring 2027");
  await expect(page).toHaveURL(new RegExp(`term=${seedTerms.spring2027.id}`));
  await expect(leave).toHaveCount(0);
  await chooseTerm("Fall 2026");
  await expect(page).toHaveURL(new RegExp(`term=${THIS_TERM}`));

  await pick(page, position, person.lastName);
  await chooseTerm("Spring 2027");
  await shot(page, testInfo, "leave-without-saving");
  await keepEditing();
  await expect(page).toHaveURL(new RegExp(`term=${THIS_TERM}`));

  await click(page.getByRole("button", { name: "Cancel", exact: true }));
  await keepEditing();

  await chooseTerm("Spring 2027");
  await click(leave.getByRole("button", { name: "Leave" }));
  await expect(page).toHaveURL(new RegExp(`term=${seedTerms.spring2027.id}`));
  await expect(term).toContainText("Spring 2027");
  await expect(chosen).toHaveCount(0);
  const { rows } = await getDb().$client.query(
    "select 1 from position_holders where position_id = $1",
    [id],
  );
  expect(rows).toEqual([]);
  await deleteGroup(page, url);
});

const saveQuestion = (page: Page) =>
  page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .filter({ hasText: "Save positions?" });

test("Confirm taking people off positions this term asks before saving, saying who comes off and who stops being an officer, and cancelling saves nothing", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const { $client } = getDb();
  const t = tag();
  const [plain, officer, stays] = [
    await makeMember({ lastName: `Pl${t}`, signIn: true }),
    await makeMember({ lastName: `Of${t}`, signIn: true }),
    await makeMember({ lastName: `St${t}`, signIn: true }),
  ];
  const position = `Usher ${t}`;
  const [envoy, herald] = [`Envoy ${t}`, `Herald ${t}`];
  const url = await groupWith(page, `Off ${t}`, [position]);
  const id = await positionId(position);
  const board: string[] = [];
  try {
    // Two positions of this test's own in the executive board, taken away
    // again however the test ends.
    for (const name of [envoy, herald]) {
      const { rows } = await $client.query(
        "insert into positions (group_id, name) values ($1, $2) returning id",
        [seedGroups.executiveBoard.id, name],
      );
      board.push(rows[0].id as string);
    }
    for (const [held, member] of [
      [id, plain],
      [board[0], officer],
      [board[0], stays],
      [board[1], stays],
    ] as const) {
      await $client.query(
        "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
        [held, member.id, THIS_TERM],
      );
    }
    const holds = async () =>
      (
        await $client.query(
          "select 1 from position_holders where position_id = any($1)",
          [[id, ...board]],
        )
      ).rows.length;
    const chip = (lastName: string) =>
      main(page).getByRole("button", { name: `Remove Pat ${lastName}` });

    await page.goto("/groups/assign");
    await click(chip(plain.lastName));
    await click(chip(officer.lastName));
    // Picking someone already chosen takes them off: they keep the other one.
    await pick(page, herald, stays.lastName);
    await expect(chip(stays.lastName)).toHaveCount(1);
    await click(page.getByRole("button", { name: "Save positions" }));

    const confirm = saveQuestion(page);
    await expect(confirm).toContainText(
      "They lose what the position gives them now. Their profile still shows they held it in Fall 2026, with the dates, unless they were added by mistake.",
    );
    const rows = confirm.getByRole("listitem");
    await expect(rows).toHaveCount(3);
    const off = (lastName: string, from: string) =>
      rows.filter({ hasText: `Pat ${lastName} comes off ${from}` });
    await expect(off(officer.lastName, envoy)).toContainText(
      "Stops being an officer",
    );
    for (const row of [
      off(plain.lastName, position),
      off(stays.lastName, herald),
    ]) {
      await expect(row).toBeVisible();
      await expect(row).not.toContainText("Stops being an officer");
    }
    await shot(page, testInfo, "save-positions-question");

    await click(confirm.getByRole("button", { name: "Cancel" }));
    await expect(confirm).toBeHidden();
    await expect(chip(plain.lastName)).toHaveCount(0);
    await expect(chip(officer.lastName)).toHaveCount(0);
    expect(await holds()).toBe(4);

    await click(page.getByRole("button", { name: "Save positions" }));
    await click(confirm.getByRole("button", { name: "Save positions" }));
    await expect(page.getByText("Saved.")).toBeVisible();
    expect(await holds()).toBe(1);
  } finally {
    await $client.query(
      "delete from position_holders where position_id = any($1)",
      [board],
    );
    // Saving a removal during the term keeps that they held it, and that
    // record has to go before its position can.
    await $client.query(
      "delete from ended_position_holdings where position_id = any($1)",
      [board],
    );
    await $client.query("delete from positions where id = any($1)", [board]);
  }
  await deleteGroup(page, url);
});

test("Confirm Assign positions saves without asking when people are only added, or only another term changes", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const [next, added] = [
    await makeMember({ lastName: `Nx${t}`, signIn: true }),
    await makeMember({ lastName: `Ad${t}`, signIn: true }),
  ];
  const position = `Porter ${t}`;
  const url = await groupWith(page, `Quiet ${t}`, [position]);
  const id = await positionId(position);
  const { $client } = getDb();
  await $client.query(
    "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
    [id, next.id, seedTerms.spring2027.id],
  );
  const holders = async () =>
    (
      await $client.query(
        "select member_id from position_holders where position_id = $1",
        [id],
      )
    ).rows.map((r) => (r as { member_id: string }).member_id);
  const save = async () => {
    await click(page.getByRole("button", { name: "Save positions" }));
    await expect(page.getByText("Saved.")).toBeVisible();
    await expect(saveQuestion(page)).toHaveCount(0);
  };

  await page.goto(`/groups/assign?term=${seedTerms.spring2027.id}`);
  await click(
    main(page).getByRole("button", { name: `Remove Pat ${next.lastName}` }),
  );
  await save();
  expect(await holders()).toEqual([]);

  await page.goto("/groups/assign");
  await pick(page, position, added.lastName);
  await save();
  expect(await holders()).toEqual([added.id]);
  await deleteGroup(page, url);
});

test("Confirm following a link in the app with an unsaved choice on Assign positions asks first, and Leave opens that page", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const person = await makeMember({ lastName: `Ln${t}`, signIn: true });
  const position = `Courier ${t}`;
  const url = await groupWith(page, `Linked ${t}`, [position]);
  const id = await positionId(position);
  await page.goto("/groups/assign");
  await pick(page, position, person.lastName);

  // Phones have the app bar's way back; desktop has the sidebar.
  const [away, address] = isPhone(page)
    ? [
        page
          .getByRole("banner")
          .getByRole("link", { name: "Groups and positions" }),
        /\/groups$/,
      ]
    : [
        page.getByRole("link", { name: "Members", exact: true }).first(),
        /\/members$/,
      ];
  const leave = page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .filter({ hasText: "Leave without saving?" });

  await click(away);
  await expect(leave).toContainText("Your changes won't be saved.");
  await shot(page, testInfo, "leave-by-a-link");
  await click(leave.getByRole("button", { name: "Keep editing" }));
  await expect(leave).toBeHidden();
  await expect(page).toHaveURL(/\/groups\/assign/);
  await expect(
    main(page).getByRole("button", { name: `Remove Pat ${person.lastName}` }),
  ).toBeVisible();

  await click(away);
  await click(leave.getByRole("button", { name: "Leave" }));
  await expect(page).toHaveURL(address);
  const { rows } = await getDb().$client.query(
    "select 1 from position_holders where position_id = $1",
    [id],
  );
  expect(rows).toEqual([]);
  await deleteGroup(page, url);
});

test("Confirm an executive board position's page underlines its group in the line saying its holders are officers", async ({
  context,
  page,
}) => {
  // Only read: other specs rely on the seeded executive board as it is.
  const { rows } = await getDb().$client.query(
    `select p.id, p.group_id, g.name from positions p
       join groups g on g.id = p.group_id
       where g.is_executive_board and g.deleted_at is null and p.deleted_at is null
       order by p.name limit 1`,
  );
  const [seat] = rows as { id: string; group_id: string; name: string }[];

  await signIn(context, SEEDED.admin);
  await page.goto(`/groups/${seat!.group_id}/positions/${seat!.id}`);
  await expect(
    page.getByText(`${seat!.name} · makes its holders officers`),
  ).toBeVisible();
  await expectUnderlined(
    page,
    page
      .locator("p", { hasText: "makes its holders officers" })
      .getByRole("link", { name: seat!.name, exact: true }),
  );
});

test("Confirm an ordinary position's page underlines its group's name only under the pointer", async ({
  context,
  page,
}) => {
  const t = tag();
  const { $client } = getDb();
  const [group] = (
    await $client.query("insert into groups (name) values ($1) returning id", [
      `Gardeners ${t}`,
    ])
  ).rows as { id: string }[];
  const [position] = (
    await $client.query(
      "insert into positions (group_id, name) values ($1, $2) returning id",
      [group!.id, `Waterer ${t}`],
    )
  ).rows as { id: string }[];

  await signIn(context, SEEDED.admin);
  await page.goto(`/groups/${group!.id}/positions/${position!.id}`);
  const link = page
    .locator("p")
    .getByRole("link", { name: `Gardeners ${t}`, exact: true });
  await page.mouse.move(0, 0);
  await expect(link).toHaveCSS("text-decoration-line", "none");
  if (!isPhone(page)) {
    await link.hover();
    await expect(link).toHaveCSS("text-decoration-line", "underline");
  }
});

test("Confirm when someone else changed a position meanwhile, saving on Assign positions saves nothing, closes Save positions?, says who holds it now with the picks kept, and saving again works", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const t = tag();
  const [before, theirs, mine] = [
    await makeMember({ lastName: `Was${t}`, signIn: true }),
    await makeMember({
      firstName: "Maya",
      lastName: `Chen${t}`,
      signIn: true,
    }),
    await makeMember({ lastName: `Own${t}`, signIn: true }),
  ];
  const position = `Purser ${t}`;
  const url = await groupWith(page, `Meanwhile ${t}`, [position]);
  const id = await positionId(position);
  const { $client } = getDb();
  await $client.query(
    "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
    [id, before.id, THIS_TERM],
  );
  const holders = async () =>
    (
      await $client.query(
        "select member_id from position_holders where position_id = $1 and term_id = $2",
        [id, THIS_TERM],
      )
    ).rows.map((r) => (r as { member_id: string }).member_id);

  await page.goto("/groups/assign");
  const picked = (name: string) =>
    main(page).getByRole("button", { name: `Remove ${name}` });
  await click(picked(`Pat ${before.lastName}`));
  await pick(page, position, mine.lastName);

  // Another officer saves this position while the page is open.
  await $client.query(
    "update position_holders set member_id = $2 where position_id = $1",
    [id, theirs.id],
  );

  const question = saveQuestion(page);
  await click(page.getByRole("button", { name: "Save positions" }));
  await click(question.getByRole("button", { name: "Save positions" }));
  await expect(question).toBeHidden();

  const flash = page.locator(":focus");
  await expect(flash).toContainText(
    "This changed while you had it open, so nothing was saved.",
  );
  await expect(flash).toContainText(
    `What you chose is still here. Check ${position}, then save again.`,
  );
  const holdsNow = main(page).getByText(
    `Maya ${theirs.lastName} holds it now.`,
  );
  await expect(holdsNow).toBeVisible();
  await expect(picked(`Pat ${mine.lastName}`)).toBeVisible();
  await expect(picked(`Pat ${before.lastName}`)).toHaveCount(0);
  expect(await holders()).toEqual([theirs.id]);
  await shot(page, testInfo, "positions-changed-meanwhile");

  await click(flash.getByRole("link", { name: position }));
  const field = page.getByRole("combobox", { name: `Holders for ${position}` });
  await expect
    .poll(() =>
      field.evaluate((input) => {
        const at = document.activeElement;
        return (
          at !== null &&
          at !== document.body &&
          at.contains(input) &&
          at.querySelectorAll('[role="combobox"]').length === 1
        );
      }),
    )
    .toBe(true);

  await click(page.getByRole("button", { name: "Save positions" }));
  await expect(question).toContainText(
    `Maya ${theirs.lastName} comes off ${position}`,
  );
  await click(question.getByRole("button", { name: "Save positions" }));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(holdsNow).toHaveCount(0);
  expect(await holders()).toEqual([mine.id]);
  await deleteGroup(page, url);
});

// Who leads a group: one position on the executive board, chosen with "Led by"
// on the group's form. Whoever holds it is part of the group, and Groups and
// positions is drawn as a tree from it. The seeded board is used as it is, with
// positions of each test's own added to it.
//
// Assumed from the design: the field is a select labelled "Led by"; the tree's
// inner lists are named "Groups {position} leads" and "Positions in {group}".
//
// Records are marked deleted and not removed, since a group keeps pointing at
// the position that led it.

/** Groups and positions of one test's own, and the way to take them off again. */
function ledWorld() {
  const t = tag();
  const client = () => getDb().$client;
  const made = { groups: [] as string[], positions: [] as string[] };
  const insert = async (sql: string, values: unknown[]) =>
    (await client().query(`${sql} returning id`, values)).rows[0].id as string;
  const addPositionRow = async (groupId: string, name: string) => {
    const full = `${name} ${t}`;
    const id = await insert(
      "insert into positions (group_id, name) values ($1, $2)",
      [groupId, full],
    );
    made.positions.push(id);
    return { id, name: full };
  };
  return {
    t,
    async group(name: string) {
      const full = `${name} ${t}`;
      const id = await insert("insert into groups (name) values ($1)", [full]);
      made.groups.push(id);
      return { id, name: full, url: `/groups/${id}` };
    },
    position: addPositionRow,
    boardPosition: (name: string) =>
      addPositionRow(seedGroups.executiveBoard.id, name),
    async holder(positionId: string, prefix: string) {
      const member = await makeMember({ lastName: `${prefix}${t}` });
      await client().query(
        "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
        [positionId, member.id, THIS_TERM],
      );
      return { id: member.id, name: `Pat ${member.lastName}` };
    },
    async clear() {
      await client().query(
        "delete from grants where group_id = any($1) or position_id = any($2)",
        [made.groups, made.positions],
      );
      await client().query(
        "update positions set deleted_at = now() where id = any($1) or group_id = any($2)",
        [made.positions, made.groups],
      );
      await client().query(
        "update groups set deleted_at = now() where id = any($1)",
        [made.groups],
      );
    },
  };
}

const asking = (page: Page, question: string) =>
  page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .filter({ hasText: question })
    .last();

/** Opens a group's form, chooses who leads it and presses "Save changes". */
async function chooseLeader(page: Page, groupUrl: string, leader: string) {
  await page.goto(groupUrl);
  await click(page.getByRole("button", { name: "Edit group" }).first());
  await dialog(page).getByLabel("Led by").selectOption({ label: leader });
  await click(dialog(page).getByRole("button", { name: "Save changes" }));
}

/** The same for a position nobody holds, which saves without asking. */
async function leadWithNobody(page: Page, groupUrl: string, leader: string) {
  await chooseLeader(page, groupUrl, leader);
  await expectNoDialog(page);
  await expect(page.getByText("Saved.").first()).toBeVisible();
}

const desktopOnly = (testInfo: TestInfo) =>
  test.skip(
    testInfo.project.name.startsWith("phone"),
    "An officer's screen: what it says doesn't change with the width.",
  );

test("Confirm setting a committee's Led by shows who becomes part of it before it saves, and then the group's page, the position's page and the tree say who leads it", async ({
  context,
  page,
}, testInfo) => {
  desktopOnly(testInfo);
  const w = ledWorld();
  try {
    const vp = await w.boardPosition("Service Vice President");
    const committee = await w.group("Outreach Committee");
    const chair = await w.position(committee.id, "Outreach Chair");
    const leader = await w.holder(vp.id, "Ld");
    await signIn(context, SEEDED.admin);
    const m = main(page);

    // The executive board has no leader, so its form has no such field.
    await page.goto(`/groups/${seedGroups.executiveBoard.id}`);
    await click(page.getByRole("button", { name: "Edit group" }).first());
    await expect(dialog(page).getByLabel("Name")).toBeVisible();
    await expect(dialog(page).getByLabel("Led by")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expectNoDialog(page);

    await page.goto(committee.url);
    await click(page.getByRole("button", { name: "Edit group" }).first());
    const form = dialog(page);
    const ledBy = form.getByLabel("Led by");
    await expect(ledBy.locator("option:checked")).toHaveText("Nobody");
    await expect(
      form.getByText(
        "Whoever holds this position counts as part of the group, and gets what the group gets.",
      ),
    ).toBeVisible();
    await ledBy.selectOption({ label: vp.name });
    await click(form.getByRole("button", { name: "Save changes" }));

    const question = `Make ${vp.name} the leader of ${committee.name}?`;
    const confirm = asking(page, question);
    await expect(confirm).toContainText(
      "This starts now, in Fall 2026. Past terms don't change.",
    );
    await expect(confirm).toContainText(
      `${leader.name} becomes part of ${committee.name}`,
    );
    await shot(page, testInfo, "leader-asked-before-saving");

    // Cancel goes back to the form as it was, and nothing is saved yet.
    await click(confirm.getByRole("button", { name: "Cancel" }));
    await expect(ledBy.locator("option:checked")).toHaveText(vp.name);
    await click(form.getByRole("button", { name: "Save changes" }));
    await click(
      asking(page, question).getByRole("button", { name: "Save changes" }),
    );
    await expect(page.getByText("Saved.").first()).toBeVisible();
    await expectNoDialog(page);

    await page.goto(committee.url);
    await expect(m).toContainText(`Led by ${vp.name} · ${leader.name}`);
    await expect(
      m.getByRole("link", { name: vp.name, exact: true }),
    ).toBeVisible();
    // The leader isn't listed as holding a position in the committee.
    await expect(
      m.getByRole("link", { name: new RegExp(chair.name) }),
    ).toContainText("No one this term");
    await shot(page, testInfo, "group-page-says-who-leads");

    await click(m.getByRole("link", { name: vp.name, exact: true }));
    await expect(m).toContainText(`Leads ${committee.name}`);

    await page.goto("/groups");
    await expect(
      m
        .getByRole("list", { name: `Groups ${vp.name} leads` })
        .getByRole("link", { name: `${committee.name}, led by ${vp.name}` }),
    ).toBeVisible();
  } finally {
    await w.clear();
  }
});

test("Confirm Groups and positions shows each board position's groups and their positions under it, lists unled groups after, and reads and opens by keyboard on a phone and a desktop", async ({
  context,
  page,
}, testInfo) => {
  const w = ledWorld();
  try {
    const vp = await w.boardPosition("Service Vice President");
    const committee = await w.group("Outreach Committee");
    const chair = await w.position(committee.id, "Outreach Chair");
    const unled = await w.group("Socials Crew");
    const host = await w.position(unled.id, "Host");
    await signIn(context, SEEDED.admin);
    await leadWithNobody(page, committee.url, vp.name);
    const leader = await w.holder(vp.id, "Ld");
    const worker = await w.holder(chair.id, "Wk");

    await page.goto("/groups");
    const m = main(page);
    await expect(
      m.getByRole("heading", { level: 2, name: /Executive Board/ }),
    ).toBeVisible();
    await expect(
      m.getByRole("heading", { level: 2, name: /Groups nobody leads/ }),
    ).toBeVisible();
    await expect(m.getByRole("tree")).toHaveCount(0);

    const vpRow = m.getByRole("link", {
      name: `${vp.name}, ${leader.name}`,
      exact: true,
    });
    const groupRow = m
      .getByRole("list", { name: `Groups ${vp.name} leads` })
      .getByRole("link", {
        name: `${committee.name}, led by ${vp.name}`,
        exact: true,
      });
    const chairRow = m
      .getByRole("list", { name: `Positions in ${committee.name}` })
      .getByRole("link", {
        name: `${chair.name}, ${worker.name}`,
        exact: true,
      });
    await expect(vpRow).toBeVisible();
    await expect(groupRow).toBeVisible();
    await expect(chairRow).toBeVisible();
    // The leader holds nothing in the committee, so isn't among its positions.
    await expect(
      m.getByRole("list", { name: `Positions in ${committee.name}` }),
    ).not.toContainText(leader.name);

    // A group nobody leads is listed once, after the tree.
    const unledRow = m.getByRole("link", { name: unled.name, exact: true });
    await expect(unledRow).toBeVisible();
    await expect(
      m.getByRole("link", { name: `${host.name}, No one this term` }),
    ).toBeVisible();
    await expect(
      m.getByRole("link", { name: committee.name, exact: true }),
    ).toHaveCount(0);

    const box = async (text: string) =>
      (await m.getByText(text, { exact: true }).first().boundingBox())!;
    const [vpName, groupName, chairName, unledName] = [
      await box(vp.name),
      await box(committee.name),
      await box(chair.name),
      await box(unled.name),
    ];
    expect(groupName.y).toBeGreaterThan(vpName.y);
    expect(chairName.y).toBeGreaterThan(groupName.y);
    expect(unledName.y).toBeGreaterThan(chairName.y);
    // Each level sits 24px further in.
    expect(Math.abs(groupName.x - vpName.x - 24)).toBeLessThanOrEqual(1);
    expect(Math.abs(chairName.x - groupName.x - 24)).toBeLessThanOrEqual(1);

    const [holder, chairHolder] = [
      await box(leader.name),
      await box(worker.name),
    ];
    if (isPhone(page)) {
      // Two lines: the holder under the position's name.
      expect(holder.y).toBeGreaterThanOrEqual(vpName.y + vpName.height - 1);
      expect(
        Math.abs((await vpRow.boundingBox())!.height - 56),
      ).toBeLessThanOrEqual(1);
    } else {
      // One line, with holders reading down one column at every level.
      expect(Math.abs(holder.y - vpName.y)).toBeLessThanOrEqual(6);
      expect(Math.abs(holder.x - chairHolder.x)).toBeLessThanOrEqual(1);
    }
    await shot(page, testInfo, "groups-and-positions-tree");

    await vpRow.focus();
    await page.keyboard.press("Tab");
    await expect(groupRow).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(chairRow).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("heading", { name: chair.name, level: 1 }),
    ).toBeVisible();
  } finally {
    await w.clear();
  }
});

test("Confirm changing or clearing who leads a committee shows who starts and who stops being part of it before it saves", async ({
  context,
  page,
}, testInfo) => {
  desktopOnly(testInfo);
  const w = ledWorld();
  try {
    const first = await w.boardPosition("Service Vice President");
    const second = await w.boardPosition("Fellowship Vice President");
    const committee = await w.group("Outreach Committee");
    await signIn(context, SEEDED.admin);
    await leadWithNobody(page, committee.url, first.name);
    const out = await w.holder(first.id, "Ou");
    const incoming = await w.holder(second.id, "In");
    const m = main(page);

    await chooseLeader(page, committee.url, second.name);
    const change = asking(
      page,
      `Make ${second.name} the leader of ${committee.name}?`,
    );
    await expect(change).toContainText(
      `${incoming.name} becomes part of ${committee.name}`,
    );
    await expect(change).toContainText(
      `${out.name} stops being part of ${committee.name}`,
    );
    await shot(page, testInfo, "leader-change-says-who");
    await click(change.getByRole("button", { name: "Save changes" }));
    await expectNoDialog(page);
    await page.goto(committee.url);
    await expect(m).toContainText(`Led by ${second.name} · ${incoming.name}`);

    await chooseLeader(page, committee.url, "Nobody");
    const clear = asking(page, `Leave ${committee.name} without a leader?`);
    await expect(clear).toContainText(
      `Whoever holds ${second.name} stops getting what the group gets`,
    );
    await expect(clear).toContainText(
      `${incoming.name} stops being part of ${committee.name}`,
    );
    await click(clear.getByRole("button", { name: "Save changes" }));
    await expectNoDialog(page);
    await page.goto(committee.url);
    await expect(
      page.getByRole("heading", { name: committee.name }).first(),
    ).toBeVisible();
    await expect(m.getByText("Led by")).toHaveCount(0);
  } finally {
    await w.clear();
  }
});

test("Confirm deleting a committee or the position that leads it says what happens to the leader first, and deleting the position leaves the committee with none", async ({
  context,
  page,
}, testInfo) => {
  desktopOnly(testInfo);
  const w = ledWorld();
  try {
    const vp = await w.boardPosition("Service Vice President");
    const committee = await w.group("Outreach Committee");
    await signIn(context, SEEDED.admin);
    await leadWithNobody(page, committee.url, vp.name);
    const leader = await w.holder(vp.id, "Ld");
    const m = main(page);

    await page.goto(committee.url);
    await click(page.getByRole("button", { name: /^Delete group/ }).first());
    const group = dialog(page);
    await expect(group).toContainText(`Led by ${vp.name}`);
    await expect(group).toContainText(
      `${leader.name} stops being part of it, and loses what it gives them now.`,
    );
    await click(group.getByRole("button", { name: "Cancel" }));
    await expectNoDialog(page);

    await page.goto(
      `/groups/${seedGroups.executiveBoard.id}/positions/${vp.id}`,
    );
    await click(page.getByRole("button", { name: /^Delete position/ }).first());
    const position = dialog(page);
    await expect(position).toContainText(
      `${committee.name} will have no leader`,
    );
    await expect(position).toContainText(
      "Its holders stop being part of it, unless they hold a position there.",
    );
    await shot(page, testInfo, "delete-leading-position");
    await click(position.getByRole("button", { name: "Delete position" }));
    await expectNoDialog(page);

    await page.goto(committee.url);
    await expect(
      page.getByRole("heading", { name: committee.name }).first(),
    ).toBeVisible();
    await expect(m.getByText("Led by")).toHaveCount(0);
  } finally {
    await w.clear();
  }
});

test("Confirm marking a committee as the executive board names the groups that will have no leader before it saves", async ({
  context,
  page,
}, testInfo) => {
  desktopOnly(testInfo);
  const w = ledWorld();
  try {
    const vp = await w.boardPosition("Service Vice President");
    const committee = await w.group("Outreach Committee");
    const candidate = await w.group("Candidate Council");
    await w.position(candidate.id, "Speaker");
    await signIn(context, SEEDED.admin);
    await leadWithNobody(page, committee.url, vp.name);
    const leader = await w.holder(vp.id, "Ld");

    await page.goto(candidate.url);
    await click(page.getByRole("button", { name: "Edit group" }).first());
    const form = dialog(page);
    await expect(form.getByLabel("Led by")).toBeVisible();
    await form.getByLabel("This is the executive board").check();
    await expect(form.getByLabel("Led by")).toHaveCount(0);
    await click(form.getByRole("button", { name: "Save changes" }));

    const confirm = asking(page, `Make ${candidate.name} the executive board?`);
    await expect(confirm).toContainText(/will have no leader/);
    await expect(confirm).toContainText(
      "The people leading them stop being part of them, unless they hold a position there.",
    );
    await click(confirm.getByText(/will have no leader/));
    await expect(confirm).toContainText(
      `${committee.name}, led by ${vp.name}: ${leader.name}`,
    );
    await shot(page, testInfo, "new-board-names-groups-without-a-leader");
    await click(confirm.getByRole("button", { name: "Cancel" }));
  } finally {
    await w.clear();
  }
});

test("Confirm a role given to a committee is shown to its leader and on the leading position as coming from the committee they lead", async ({
  context,
  page,
}, testInfo) => {
  desktopOnly(testInfo);
  const w = ledWorld();
  try {
    const vp = await w.boardPosition("Service Vice President");
    const committee = await w.group("Outreach Committee");
    const db = getDb();
    const [role] = await db
      .insert(roles)
      .values({ name: `Committee money ${w.t}` })
      .returning({ id: roles.id });
    await db
      .insert(rolePermissions)
      .values({ roleId: role!.id, permission: "manage-the-ledger" });
    await db
      .insert(grants)
      .values({ roleId: role!.id, termId: THIS_TERM, groupId: committee.id });
    await signIn(context, SEEDED.admin);
    await leadWithNobody(page, committee.url, vp.name);
    const leader = await w.holder(vp.id, "Ld");
    const m = main(page);

    await page.goto(`/members/${leader.id}/permissions`);
    await expect(
      m.getByText(
        `Committee money ${w.t} · Leads ${committee.name} · Fall 2026`,
      ),
    ).toBeVisible();
    await shot(page, testInfo, "permission-source-names-the-led-committee");

    await page.goto(
      `/groups/${seedGroups.executiveBoard.id}/positions/${vp.id}`,
    );
    await expect(
      m.getByRole("link", {
        name: new RegExp(
          `Committee money ${w.t}.*Leads ${committee.name} · Fall 2026`,
        ),
      }),
    ).toBeVisible();
  } finally {
    await w.clear();
  }
});
