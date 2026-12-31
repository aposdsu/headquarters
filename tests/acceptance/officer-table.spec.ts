import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { seedAccountTypes, seedGroups } from "../../server/db/seed.ts";
import { positions } from "../../server/db/schema.ts";
import { readFile } from "node:fs/promises";
import { sessionCookies, signIn } from "../support/auth";
import { test, expect, checkAccessibility } from "../support/test";
import { bigOf, lineIn, world } from "./family-tree-helpers";
import { sidewaysScroll } from "./layout-helpers";
import {
  INVITATIONS,
  markBounced,
  seedInvitation,
} from "./invitations-helpers";
import {
  STARTING_COLUMNS,
  TABLE,
  auditFor,
  cell,
  cellDialog,
  chooseInCell,
  dragEdge,
  edgeOf,
  escapeOutsideSearch,
  settledBox,
  grid,
  header,
  nextSave,
  openChoice,
  openText,
  option,
  shownWhole,
  textField,
  tickIn,
  typeIn,
  widthOf,
  closePanel,
  headers,
  main,
  memberNow,
  officerWith,
  openPanel,
  openTable,
  order,
  pick,
  query,
  revoke,
  row,
  saveButton,
  signInAndOpen,
  startEditing,
  statusNow,
  typeAt,
} from "./officer-table-helpers";
import { queuedKindsFor } from "./people-import-helpers";
import { cleanUpFields, makeField } from "./profile-fields-helpers";
import {
  LAST_TERM,
  THIS_TERM,
  bodyText,
  makeAccountType,
  makeMany,
  makeMember,
  searchField,
  tag,
} from "./roster-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";
import { optionTexts } from "./select-helpers";
import { REFUSED_OR_NOT_FOUND } from "./refused-page";
import { whileChangingPermissions } from "./two-step-reset-helpers";

// The officer table: the Members tab of Membership, where officers change
// member records one at a time or many at once. What the menu's Membership
// entry points at with each switch on or off is in officer-table.test.ts; the
// switched-off server is in roster.switches-off.spec.ts.
//
// SHARED STATE: every spec runs in parallel against one seeded database, so
// each test makes its own officer and people and searches for them.
import {
  answers,
  closeAgain,
  openWithoutScripts,
  topOf,
} from "./first-drawing-helpers";

needsDatabase();
test.afterEach(cleanUpFields);

const ALL = [
  "manage-the-roster",
  "edit-member-details",
  "change-a-members-status",
  "manage-groups-and-positions",
];

const DESKTOP_ONLY = "Phones don't edit inside the table or paginate.";

const full = (lastName: string) => `Pat ${lastName}`;

// --- Who sees it, and what it starts with -----------------------------------

test("Confirm the menu's Membership entry opens the Members tab, one table with the checkbox and Name first, then Status, Position, PNM class, Email, Phone and Last signed in", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Type${t}`);
  const officer = await officerWith("manage-the-roster");
  const noah = await makeMember({
    lastName: `Noah${t}`,
    pronouns: "he/him",
    phone: "619-555-0134",
    typeId: type.id,
  });
  await markBounced(noah.id);

  await signIn(context, officer.email);
  await page.goto("/");
  const entry = (await openMenu(page)).getByRole("link", {
    name: "Membership",
    exact: true,
  });
  await expect(entry).toHaveAttribute("href", new RegExp(`${TABLE}$`));
  await click(entry);
  await expect(page).toHaveURL(new RegExp(`${TABLE}$`));
  await expect(page.getByRole("tab", { name: /^Members/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("tab", { name: /^Invitations/ })).toHaveCount(0);
  await searchField(page).fill(t);

  const name = full(`Noah${t}`);
  await expect(row(page, name)).toBeVisible();
  const shown = (await headers(page)).filter((h) =>
    [...STARTING_COLUMNS, "Email bounces", "Two-step sign-in"].includes(h),
  );
  expect(shown).toEqual(STARTING_COLUMNS);
  await expect(row(page, name).getByRole("checkbox")).toHaveCount(1);
  await expect(await cell(page, name, "Status")).toContainText(type.name);
  await expect(await cell(page, name, "Email")).toContainText(noah.email);
  await expect(await cell(page, name, "Phone")).toContainText(
    "+1 (619) 555-0134",
  );
  // Nothing is stacked under a name: the bounce shows in Email only.
  await expect(await cell(page, name, "Name")).not.toContainText(
    /Email bounces|Missing/,
  );
  // Read only until Edit table.
  await expect(grid(page)).toHaveAttribute("aria-readonly", "true");
  await expect(grid(page).getByRole("textbox")).toHaveCount(0);
  await expect(grid(page).getByRole("combobox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit table" })).toHaveCount(
    isPhone(page) ? 0 : 1,
  );
  await shot(page, testInfo, "officer-table");

  // Clear search goes away once pressed, so focus goes to the emptied field.
  await searchField(page).fill(`Nobody${t}`);
  await expect(page.getByText("No members found.")).toBeVisible();
  await click(page.getByRole("button", { name: "Clear search" }));
  await expect(searchField(page)).toHaveValue("");
  await expect(searchField(page)).toBeFocused();
});

test("Confirm an officer who can only remove members sees the table without Edit table or private fields, and a member with no Membership permission is refused it", async ({
  context,
  page,
}) => {
  const hidden = await makeField("Private", { visibility: "private" });
  const officer = await officerWith("remove-members");
  await signInAndOpen(page, officer);
  await expect(page.getByRole("button", { name: "Edit table" })).toHaveCount(0);
  const panel = await openPanel(page, "Columns");
  await expect(panel.getByRole("checkbox", { name: "Email" })).toBeVisible();
  await expect(panel.getByRole("checkbox", { name: hidden.name })).toHaveCount(
    0,
  );

  await context.clearCookies();
  await signIn(context, SEEDED.plain);
  const res = await page.goto(TABLE);
  const refused =
    [403, 404].includes(res?.status() ?? 0) ||
    REFUSED_OR_NOT_FOUND.test(await bodyText(page));
  expect(refused, `${TABLE} refuses this member`).toBe(true);
  await expect(main(page).getByRole("grid")).toHaveCount(0);
});

// --- Columns ----------------------------------------------------------------

test("Confirm adding, removing and reordering columns changes the table at once, is remembered after a reload, and Reset to the starting columns puts it back", async ({
  page,
}, testInfo) => {
  const t = tag();
  const major = await makeField("Major");
  const officer = await officerWith("manage-the-roster");
  await makeMember({ lastName: `Cols${t}` });
  await signInAndOpen(page, officer, t);
  const known = [...STARTING_COLUMNS, "Email bounces", major.name];
  const shown = async () =>
    (await headers(page)).filter((h) => known.includes(h));
  await expect.poll(shown).toEqual(STARTING_COLUMNS);

  let panel = await openPanel(page, "Columns");
  for (const offered of [
    "Status",
    "PNM class",
    "Position",
    "Pronouns",
    "Full first name",
    "Email",
    "Phone",
    "Birthday",
    "Last signed in",
    "Two-step sign-in",
    "Email bounces",
    major.name,
  ]) {
    await expect(
      panel.getByRole("checkbox", { name: offered, exact: true }),
    ).toBeVisible();
  }
  await expect(
    panel.getByRole("checkbox", { name: /Owes|Progress|Missing/ }),
  ).toHaveCount(0);

  await click(panel.getByRole("checkbox", { name: major.name }));
  await click(panel.getByRole("checkbox", { name: "Email bounces" }));
  await click(panel.getByRole("checkbox", { name: "Phone", exact: true }));
  // Email goes to the top of the list by keyboard, so ahead of Status.
  const handle = panel.getByRole("button", {
    name: "Reorder Email",
    exact: true,
  });
  await handle.focus();
  await page.keyboard.press("Space");
  for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Space");
  await closePanel(page);

  const after = async () => {
    const list = await shown();
    return {
      set: [...list].sort(),
      emailAfterName: list.indexOf("Email") === 1,
    };
  };
  const expected = {
    set: [
      ...STARTING_COLUMNS.filter((c) => c !== "Phone"),
      "Email bounces",
      major.name,
    ].sort(),
    emailAfterName: true,
  };
  await expect.poll(after).toEqual(expected);
  await shot(page, testInfo, "columns-changed");

  await openTable(page, t);
  await expect.poll(after).toEqual(expected);

  panel = await openPanel(page, "Columns");
  await click(control(panel, "Reset to the starting columns"));
  await closePanel(page);
  await expect.poll(shown).toEqual(STARTING_COLUMNS);
});

// --- Sorting ----------------------------------------------------------------

test("Confirm the table starts sorted by Status in Account types' order with Alumni last, then Name, pressing a header sorts by it and again reverses it, and empty cells stay last", async ({
  page,
}, testInfo) => {
  const t = tag();
  // Account types' order is the reverse of the alphabet here. The seeded
  // Alumni type comes before both in that order, and still sorts last.
  const first = await typeAt(`Zulu${t}`, 901);
  const second = await typeAt(`Alpha${t}`, 902);
  const officer = await officerWith("manage-the-roster");
  const bea = { lastName: `Bea${t}`, typeId: first.id, phone: "619-555-0102" };
  const ann = { lastName: `Ann${t}`, typeId: second.id, phone: "619-555-0101" };
  const cy = { lastName: `Cy${t}`, typeId: second.id };
  const dee = { lastName: `Dee${t}`, email: null };
  await makeMember({ ...bea, firstName: "Bea" });
  await makeMember({ ...ann, firstName: "Ann" });
  await makeMember({ ...cy, firstName: "Cy" });
  await makeMember({ ...dee, firstName: "Dee" });
  await makeMember({
    lastName: `Eve${t}`,
    firstName: "Eve",
    typeId: seedAccountTypes.alumni.id,
  });
  const [B, A, C, D, E] = [
    `Bea Bea${t}`,
    `Ann Ann${t}`,
    `Cy Cy${t}`,
    `Dee Dee${t}`,
    `Eve Eve${t}`,
  ];
  const names = [A, B, C, D, E];
  await signInAndOpen(page, officer, t);

  const sorted = () => order(page, names);
  const header = (name: string) =>
    main(page).getByRole("columnheader", { name, exact: true });
  const press = (name: string) =>
    click(header(name).getByRole("button", { name }));

  await expect.poll(sorted).toEqual([B, A, C, E, D]);
  await press("Status");
  await expect.poll(sorted).toEqual([E, A, C, B, D]);

  await press("Name");
  await expect.poll(sorted).toEqual([A, B, C, D, E]);
  await expect(header("Name")).toHaveAttribute("aria-sort", "ascending");
  await press("Name");
  await expect.poll(sorted).toEqual([E, D, C, B, A]);
  await expect(header("Name")).toHaveAttribute("aria-sort", "descending");

  // Cy and Dee have no phone: last whichever way it's sorted.
  await press("Phone");
  await expect.poll(async () => (await sorted()).slice(0, 2)).toEqual([A, B]);
  await press("Phone");
  await expect.poll(async () => (await sorted()).slice(0, 2)).toEqual([B, A]);
  await shot(page, testInfo, "sorted-by-phone");
});

// --- Filters ----------------------------------------------------------------

test("Confirm only members matching every everyday filter and filter row show, each filter is a chip that removes it, and a saved filter can be chosen again", async ({
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Type${t}`);
  const officer = await officerWith("manage-the-roster");
  const old = await makeMember({ lastName: `Old${t}`, typeId: type.id });
  await query(
    "insert into member_account_types (member_id, term_id, account_type_id) values ($1, $2, $3)",
    [old.id, LAST_TERM, type.id],
  );
  await makeMember({ lastName: `New${t}`, typeId: type.id });
  await makeMember({ lastName: `Other${t}` });
  const [O, N, X] = [full(`Old${t}`), full(`New${t}`), full(`Other${t}`)];
  await signInAndOpen(page, officer, t);
  const listed = async () => (await order(page, [O, N, X])).sort();
  await expect.poll(listed).toEqual([N, O, X].sort());

  let panel = await openPanel(page, "Filter");
  await pick(panel.getByRole("combobox", { name: "Status" }), type.name);
  await closePanel(page);
  await expect.poll(listed).toEqual([N, O].sort());

  panel = await openPanel(page, "Filter");
  await click(panel.getByRole("button", { name: "Add a filter" }));
  await pick(panel.getByRole("combobox", { name: "Column" }), "Email");
  await pick(panel.getByRole("combobox", { name: "Condition" }), "contains");
  await panel.getByRole("textbox", { name: "Value" }).fill(old.email);
  await closePanel(page);
  await expect.poll(listed).toEqual([O]);
  const chips = page.getByRole("button", { name: /, remove$/ });
  await expect(chips).toHaveCount(2);
  await shot(page, testInfo, "filtered");

  panel = await openPanel(page, "Filter");
  await click(control(panel, "Save this filter"));
  const save = page.getByRole("dialog").last();
  await save.getByRole("textbox", { name: "Name" }).fill(`Saved ${t}`);
  await click(save.getByRole("button", { name: "Save filter" }));
  await closePanel(page);

  await click(chips.filter({ hasText: old.email }));
  await expect.poll(listed).toEqual([N, O].sort());
  await click(control(page, "Clear filters"));
  await expect(chips).toHaveCount(0);

  await openTable(page, t);
  panel = await openPanel(page, "Filter");
  await pick(
    panel.getByRole("combobox", { name: "Saved filters" }),
    `Saved ${t}`,
  );
  await closePanel(page);
  await expect.poll(listed).toEqual([O]);

  // PNM class is the first term HQ has a status for them in.
  await click(control(page, "Clear filters"));
  panel = await openPanel(page, "Filter");
  await pick(panel.getByRole("combobox", { name: "PNM class" }), "Spring 2026");
  await closePanel(page);
  await expect.poll(listed).toEqual([O]);
});

test("Confirm the Position, Last signed in, Email bounces and Two-step sign-in off filters show only matching members, and no match says so", async ({
  page,
}) => {
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  const bouncing = await makeMember({ lastName: `Bounce${t}` });
  await markBounced(bouncing.id);
  const off = await makeMember({ lastName: `Off${t}`, signIn: true });
  await sessionCookies(getDb(), off.email); // they have signed in
  const on = await makeMember({ lastName: `On${t}`, signIn: true });
  await query(
    'update "user" set two_factor_enabled = true where id = (select account_id from members where id = $1)',
    [on.id],
  );
  const [position] = await getDb()
    .insert(positions)
    .values({ groupId: seedGroups.service.id, name: `Chair ${t}` })
    .returning({ id: positions.id });
  await query(
    "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
    [position!.id, on.id, THIS_TERM],
  );
  const [B, F, N] = [full(`Bounce${t}`), full(`Off${t}`), full(`On${t}`)];
  await signInAndOpen(page, officer, t);
  const listed = async () => (await order(page, [B, F, N])).sort();
  const clear = () => click(control(page, "Clear filters"));
  await expect.poll(listed).toEqual([B, F, N].sort());

  let panel = await openPanel(page, "Filter");
  await click(panel.getByRole("checkbox", { name: "Email bounces" }));
  await closePanel(page);
  await expect.poll(listed).toEqual([B]);
  await expect(
    page.getByRole("button", { name: "Email bounces, remove" }),
  ).toBeVisible();
  await clear();

  panel = await openPanel(page, "Filter");
  await pick(panel.getByRole("combobox", { name: "Last signed in" }), "Never");
  await closePanel(page);
  await expect.poll(listed).toEqual([B, N].sort());
  await clear();

  panel = await openPanel(page, "Filter");
  await click(panel.getByRole("checkbox", { name: "Two-step sign-in off" }));
  await closePanel(page);
  await expect.poll(listed).not.toContain(N);
  await expect.poll(listed).toContain(F);
  const twoStep = page.getByRole("button", {
    name: "Two-step sign-in off, remove",
    exact: true,
  });
  await expect(twoStep).toHaveText("Two-step sign-in off");
  await expect(
    page.getByRole("button", { name: /^Filter/ }),
  ).toHaveAccessibleName(/^Filter\s*1$/);

  panel = await openPanel(page, "Filter");
  await pick(panel.getByRole("combobox", { name: "Position" }), `Chair ${t}`);
  await closePanel(page);
  await expect(page.getByText("No members found.")).toBeVisible();
});

test("Confirm an officer marks a bouncing email as working from the member's profile, with nothing to confirm, and the member leaves the Email bounces filter, and the keyboard keeps its place from the Change sign-in email dialog and on the officer's own profile", async ({
  context,
  page,
}) => {
  // Three journeys through the profile and the table.
  test.slow();
  const t = tag();
  // The second permission keeps the menu there on another member's profile once
  // the item has gone, and gives nothing on the officer's own.
  const officer = await officerWith(
    "manage-the-roster",
    "force-a-password-reset",
  );
  const member = await makeMember({
    firstName: "Jordan",
    lastName: `Works${t}`,
    signIn: true,
  });
  await query(
    "update members set email_bounced_at = '2026-03-13T20:00:00Z' where id in ($1, $2)",
    [member.id, officer.id],
  );

  await signIn(context, officer.email);
  await page.goto(`/members/${member.id}`);
  const more = page.getByRole("button", { name: "More actions" });
  const item = page.getByRole("menuitem", { name: /^Mark email as working/ });
  await click(more);
  await expect(item).toContainText("Bounced Mar 13");
  await click(item);
  await expect(page.getByText("Email marked as working.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await click(more);
  await expect(
    page.getByRole("menuitem", { name: "Change sign-in email…" }),
  ).toBeVisible();
  await expect(item).toHaveCount(0);

  await openTable(page, t);
  const name = `Jordan Works${t}`;
  await expect(row(page, name)).toBeVisible();
  const panel = await openPanel(page, "Filter");
  await click(panel.getByRole("checkbox", { name: "Email bounces" }));
  await closePanel(page);
  await expect(page.getByText("No members found.")).toBeVisible();
  await expect(row(page, name)).toHaveCount(0);

  const bounceAgain = () =>
    query(
      "update members set email_bounced_at = '2026-03-13T20:00:00Z' where id = $1",
      [member.id],
    );
  const working = page.getByText("Email marked as working.");
  const bouncedAt = async () =>
    (
      await query("select email_bounced_at from members where id = $1", [
        member.id,
      ])
    )[0]!.email_bounced_at;
  const rowMore = row(page, name).getByRole("button", {
    name: `More for ${name}`,
  });

  // The same from the menu on the member's row in the table.
  await bounceAgain();
  await openTable(page, t);
  await click(rowMore);
  await expect(item).toContainText("Bounced Mar 13");
  await click(item);
  await expect(working).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await bouncedAt()).toBeNull();

  // Phones also have it under the email on the row's Edit details page. The
  // Email field, and so the hint, is for officers who may change that email.
  // The table is opened again first, so the last step's message, in the same
  // words, is gone.
  if (isPhone(page)) {
    await bounceAgain();
    await openTable(page, t);
    await click(rowMore);
    await click(page.getByRole("menuitem", { name: "Edit details" }));
    const hint = page.getByText(
      /Emails to this address bounce\. Check it with Jordan\./,
    );
    await expect(hint).toBeVisible();
    const mark = { name: "Mark email as working" };
    await click(
      page.getByRole("link", mark).or(page.getByRole("button", mark)),
    );
    await expect(working).toBeVisible();
    await expect(hint).toHaveCount(0);
    expect(await bouncedAt()).toBeNull();
  }

  // The same from the Change sign-in email dialog, once it bounces again.
  await query("update members set email_bounced_at = now() where id = $1", [
    member.id,
  ]);
  await page.goto(`/members/${member.id}`);
  await more.focus();
  await page.keyboard.press("Enter");
  await page
    .getByRole("menuitem", { name: "Change sign-in email…" })
    .press("Enter");
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("button", { name: "Mark email as working" })
    .press("Enter");
  await expect(page.getByText("Email marked as working.")).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(more).toBeFocused();

  // On their own profile it's the menu's only item, so the menu goes with it.
  await page.goto(`/members/${officer.id}`);
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem")).toHaveCount(1);
  await expect(item).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Email marked as working.")).toBeVisible();
  await expect(more).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("Confirm each filter chip's accessible name is its visible text followed by ', remove', the page passes axe with the chips showing, and pressing a chip removes its filter", async ({
  page,
}) => {
  const t = tag();
  const type = await makeAccountType(`Chip${t}`);
  const officer = await officerWith("manage-the-roster");
  await makeMember({ lastName: `In${t}`, typeId: type.id });
  const bounced = await makeMember({
    lastName: `Bounced${t}`,
    typeId: type.id,
  });
  await markBounced(bounced.id);
  await signInAndOpen(page, officer, t);

  const panel = await openPanel(page, "Filter");
  await pick(panel.getByRole("combobox", { name: "Status" }), type.name);
  await click(panel.getByRole("checkbox", { name: "Email bounces" }));
  await closePanel(page);

  const status = page.getByRole("button", {
    name: `Status ${type.name}, remove`,
    exact: true,
  });
  const only = page.getByRole("button", {
    name: "Email bounces, remove",
    exact: true,
  });
  await expect(status).toBeVisible();
  await expect(only).toBeVisible();
  await expect(status).toContainText(`Status ${type.name}`);
  await expect(only).toHaveText("Email bounces");
  await checkAccessibility(page);

  await expect(row(page, full(`In${t}`))).toHaveCount(0);
  await click(only);
  await expect(only).toHaveCount(0);
  await expect(status).toBeVisible();
  await expect(row(page, full(`In${t}`))).toBeVisible();
});

// --- Editing in place -------------------------------------------------------

test("Confirm an officer edits Status, Phone, Email, Position and a profile field in the table, saves them together with the toast Saved., and each member's change is audited", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const from = await makeAccountType(`From${t}`);
  const to = await makeAccountType(`To${t}`);
  const major = await makeField("Major");
  const officer = await officerWith(...ALL);
  const [position] = await getDb()
    .insert(positions)
    .values({ groupId: seedGroups.service.id, name: `Chair ${t}` })
    .returning({ id: positions.id });
  const make = (n: string) =>
    makeMember({ lastName: `${n}${t}`, typeId: from.id });
  const [s, p, e, h, m] = await Promise.all(
    ["Sta", "Pho", "Ema", "Hol", "Maj"].map(make),
  );
  await signInAndOpen(page, officer);
  const panel = await openPanel(page, "Columns");
  await click(panel.getByRole("checkbox", { name: major.name }));
  await closePanel(page);
  await searchField(page).fill(t);
  await startEditing(page);
  // Row numbers take the checkboxes' place.
  await expect(grid(page).getByRole("checkbox")).toHaveCount(0);
  for (const readOnly of ["Name", "PNM class", "Last signed in"]) {
    await expect(
      await cell(page, full(`Sta${t}`), readOnly),
      readOnly,
    ).toHaveAttribute("aria-readonly", "true");
  }

  await chooseInCell(page, full(`Sta${t}`), "Status", to.name);
  await typeIn(page, full(`Pho${t}`), "Phone", "619-555-0177");
  const email = `changed-${t}@example.test`;
  await typeIn(page, full(`Ema${t}`), "Email", email);
  await tickIn(page, full(`Hol${t}`), "Position", [`Chair ${t}`]);
  await typeIn(page, full(`Maj${t}`), major.name, "Biology");
  await expect(
    await cell(page, full(`Maj${t}`), major.name),
  ).toHaveAccessibleName(/^Biology,? changed$/);
  // Nothing is saved until Save changes.
  expect(await statusNow(s!.id, THIS_TERM)).toBe(from.id);
  expect((await memberNow(p!.id)).phone).toBeNull();
  expect((await memberNow(e!.id)).email).toBe(e!.email);
  await expect(page.getByText("5 unsaved changes").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Discard" })).toBeVisible();
  await shot(page, testInfo, "unsaved-changes");
  await click(saveButton(page));

  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit table" })).toBeVisible();
  expect(await statusNow(s!.id, THIS_TERM)).toBe(to.id);
  expect((await memberNow(p!.id)).phone).toBe("+1 (619) 555-0177");
  expect((await memberNow(e!.id)).email).toBe(email);
  expect(
    await query(
      "select 1 from position_holders where position_id = $1 and member_id = $2 and term_id = $3",
      [position!.id, h!.id, THIS_TERM],
    ),
  ).toHaveLength(1);
  expect(
    await query(
      "select value from profile_answers where member_id = $1 and field_id = $2",
      [m!.id, major.id],
    ),
  ).toEqual([{ value: "Biology" }]);
  for (const changed of [s, p, e, h, m]) {
    expect(
      (await auditFor(changed!.id, officer.id)).length,
      changed!.lastName,
    ).toBeGreaterThan(0);
  }
});

test("Confirm a row with an invalid email is not saved, says why, and keeps what was typed while the other rows save", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const officer = await officerWith(...ALL);
  const bad = await makeMember({ lastName: `Bad${t}` });
  const good = await makeMember({ lastName: `Good${t}` });
  await signInAndOpen(page, officer, t);
  await startEditing(page);
  const wrong = "Enter an email address, like name@example.com.";
  const field = await openText(page, full(`Bad${t}`), "Email");
  await field.fill("not-an-email");
  await field.press("Enter");
  // Leaving a wrong value by Enter keeps the selection there, with the message.
  const at = await cell(page, full(`Bad${t}`), "Email");
  await expect(at).toBeFocused();
  await expect(at).toHaveAttribute("aria-invalid", "true");
  await expect(at).toHaveAccessibleDescription(wrong);
  await typeIn(page, full(`Good${t}`), "Phone", "619-555-0188");
  await click(saveButton(page));

  await expect(
    page.getByText("1 row wasn't saved.", { exact: true }),
  ).toBeVisible();
  await click(
    main(page).getByRole("link", {
      name: `${full(`Bad${t}`)}: ${wrong}`,
      exact: true,
    }),
  );
  await expect(at).toBeFocused();
  await expect(at).toHaveAccessibleName(/^not-an-email,? changed$/);
  await shot(page, testInfo, "row-not-saved");
  await expect
    .poll(async () => (await memberNow(good.id)).phone)
    .toBe("+1 (619) 555-0188");
  expect((await memberNow(bad.id)).email).toBe(bad.email);
});

test("Confirm a row with an email over 254 characters is not saved, says why, and the other rows save", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const officer = await officerWith(...ALL);
  const bad = await makeMember({ lastName: `Long${t}` });
  const good = await makeMember({ lastName: `Good${t}` });
  await signInAndOpen(page, officer, t);
  await startEditing(page);
  const email = `${"a".repeat(250)}@example.test`;
  await typeIn(page, full(`Long${t}`), "Email", email);
  await typeIn(page, full(`Good${t}`), "Phone", "619-555-0199");
  await click(saveButton(page));

  await expect(
    page.getByText("1 row wasn't saved.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/enter an email address, like name@example\.com/i).first(),
  ).toBeVisible();
  await expect(
    await cell(page, full(`Long${t}`), "Email"),
  ).toHaveAccessibleName(new RegExp(`^${email},? changed$`));
  await shot(page, testInfo, "row-with-long-email-not-saved");
  await expect
    .poll(async () => (await memberNow(good.id)).phone)
    .toBe("+1 (619) 555-0199");
  expect((await memberNow(bad.id)).email).toBe(bad.email);
});

test("Confirm when the only changed row can't be saved, the table says so and keeps what was typed", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const officer = await officerWith(...ALL);
  const bad = await makeMember({ lastName: `Only${t}` });
  await signInAndOpen(page, officer, t);
  await startEditing(page);
  await typeIn(page, full(`Only${t}`), "Email", "not-an-email");
  await click(saveButton(page));

  // One sentence in place of both: there was nothing else to save.
  await expect(page.getByText("Nothing was saved.")).toBeVisible();
  for (const other of [
    /1 row wasn't saved/,
    /Everything else was/,
    /Your other changes are still here/,
  ]) {
    await expect(page.getByText(other)).toHaveCount(0);
  }
  await expect(
    page.getByText(/enter an email address, like name@example\.com/i).first(),
  ).toBeVisible();
  await expect(
    await cell(page, full(`Only${t}`), "Email"),
  ).toHaveAccessibleName(/^not-an-email,? changed$/);
  await shot(page, testInfo, "only-row-not-saved");
  expect((await memberNow(bad.id)).email).toBe(bad.email);
});

test("Confirm Discard puts the table back, and leaving with unsaved changes asks Leave without saving?", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  const pat = await makeMember({ lastName: `Leave${t}` });
  const name = full(`Leave${t}`);
  await signInAndOpen(page, officer, t);
  const type = async () => {
    await startEditing(page);
    await typeIn(page, name, "Phone", "619-555-0199");
    await expect(page.getByText("1 unsaved change").first()).toBeVisible();
  };
  await type();
  await click(page.getByRole("button", { name: "Discard" }));
  await expect(page.getByRole("button", { name: "Edit table" })).toBeVisible();
  await expect(await cell(page, name, "Phone")).not.toContainText("0199");

  await type();
  await click(row(page, name).getByRole("link", { name, exact: true }));
  const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));
  await expect(dialog.getByText("Leave without saving?")).toBeVisible();
  await expect(dialog.getByText("1 change will be lost.")).toBeVisible();
  await shot(page, testInfo, "leave-without-saving");
  await click(dialog.getByRole("button", { name: "Keep editing" }));
  await expect(await cell(page, name, "Phone")).toHaveAccessibleName(
    /^\+1 \(619\) 555-0199,? changed$/,
  );
  await click(row(page, name).getByRole("link", { name, exact: true }));
  await click(dialog.getByRole("button", { name: "Leave" }));
  await expect(page).toHaveURL(new RegExp(`/members/${pat.id}$`));
  expect((await memberNow(pat.id)).phone).toBeNull();
});

test("Confirm an email changed in the table sends a new invitation to someone who hasn't accepted theirs, for an officer with invitations switched on", async ({
  page,
}) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const type = await makeAccountType(`Type${t}`);
  const officer = await officerWith(
    "manage-the-roster",
    "edit-member-details",
    "invite-and-import-members",
  );
  const invited = await seedInvitation(officer, {
    lastName: `Wait${t}`,
    typeId: type.id,
  });
  const before = (await queuedKindsFor(invited.memberId)).length;
  await signInAndOpen(page, officer, t);
  await startEditing(page);
  const email = `fixed-${t}@example.test`;
  await typeIn(page, invited.name, "Email", email);
  await click(saveButton(page));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect((await memberNow(invited.memberId)).email).toBe(email);
  expect((await queuedKindsFor(invited.memberId)).length).toBeGreaterThan(
    before,
  );
});

test("Confirm Status, Email and Position are read only for an officer without the permission each one needs", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const type = await makeAccountType(`Type${t}`);
  const officer = await officerWith("manage-the-roster");
  await makeMember({ lastName: `Ro${t}`, typeId: type.id });
  await signInAndOpen(page, officer, t);
  await startEditing(page);
  const name = full(`Ro${t}`);
  await expect(await cell(page, name, "Phone")).not.toHaveAttribute(
    "aria-readonly",
    "true",
  );
  for (const column of ["Status", "Email", "Position"]) {
    const at = await cell(page, name, column);
    await expect(at, column).toHaveAttribute("aria-readonly", "true");
    await click(at);
    await page.keyboard.press("F2");
    await expect(at, column).toHaveAccessibleDescription(
      "No permission to edit.",
    );
    await expect(page.getByRole("listbox"), column).toHaveCount(0);
    await expect(page.getByRole("dialog"), column).toHaveCount(0);
    await expect(textField(page, name, column), column).toHaveCount(0);
  }
  await expect(await cell(page, name, "PNM class")).toHaveAccessibleDescription(
    "Set automatically.",
  );
  await expect(await cell(page, name, "Status")).toContainText(type.name);
  await shot(page, testInfo, "read-only-columns");
});

test("Confirm HQ refuses a status, email or position change on the server once the permission is gone, and still saves the rest", async ({
  page,
}) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const from = await makeAccountType(`From${t}`);
  const to = await makeAccountType(`To${t}`);
  const officer = await officerWith(...ALL);
  await getDb()
    .insert(positions)
    .values({ groupId: seedGroups.service.id, name: `Chair ${t}` });
  const make = (n: string) =>
    makeMember({ lastName: `${n}${t}`, typeId: from.id });
  const [s, e, h, p] = await Promise.all(
    ["Sta", "Ema", "Hol", "Pho"].map(make),
  );
  await signInAndOpen(page, officer, t);
  await startEditing(page);
  await chooseInCell(page, full(`Sta${t}`), "Status", to.name);
  await typeIn(page, full(`Ema${t}`), "Email", `refused-${t}@example.test`);
  await tickIn(page, full(`Hol${t}`), "Position", [`Chair ${t}`]);
  await typeIn(page, full(`Pho${t}`), "Phone", "619-555-0166");

  // Taken away while the table is open, so only the server can refuse.
  for (const permission of ALL.slice(1)) await revoke(officer.id, permission);
  await click(saveButton(page));

  await expect
    .poll(async () => (await memberNow(p!.id)).phone)
    .toBe("+1 (619) 555-0166");
  expect(await statusNow(s!.id, THIS_TERM)).toBe(from.id);
  expect((await memberNow(e!.id)).email).toBe(e!.email);
  expect(
    await query("select 1 from position_holders where member_id = $1", [h!.id]),
  ).toHaveLength(0);
  for (const refused of [s, e, h]) {
    expect(await auditFor(refused!.id, officer.id)).toHaveLength(0);
  }
  await expect(page.getByText("Saved.", { exact: true })).toHaveCount(0);
});

test("Confirm on a phone Edit details in a row's menu opens a page for that member, and Save changes saves them and returns to the table", async ({
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Tablet and desktop edit inside the table.");
  const t = tag();
  const from = await makeAccountType(`From${t}`);
  const to = await makeAccountType(`To${t}`);
  const officer = await officerWith(
    "manage-the-roster",
    "change-a-members-status",
  );
  const pat = await makeMember({ lastName: `Phone${t}`, typeId: from.id });
  const name = full(`Phone${t}`);
  await signInAndOpen(page, officer, t);
  await click(row(page, name).getByRole("button"));
  await click(page.getByRole("menuitem", { name: "Edit details" }));

  await expect(
    page.getByRole("heading", { name: `Edit ${name}`, level: 1 }),
  ).toBeVisible();
  // Without "Edit member details" there's no email field to change.
  await expect(page.getByRole("textbox", { name: "Email" })).toHaveCount(0);
  await pick(page.getByRole("combobox", { name: "Status" }), to.name);
  await page.getByRole("textbox", { name: "Phone" }).fill("619-555-0155");
  await shot(page, testInfo, "edit-details");
  await click(page.getByRole("button", { name: "Save changes" }));

  await expect(page).toHaveURL(new RegExp(`${TABLE}([?].*)?$`));
  expect((await memberNow(pat.id)).phone).toBe("+1 (619) 555-0155");
  expect(await statusNow(pat.id, THIS_TERM)).toBe(to.id);
  expect((await auditFor(pat.id, officer.id)).length).toBeGreaterThan(0);
});

// --- Many at once -----------------------------------------------------------

async function optionsOf(list: Locator) {
  if ((await list.getAttribute("role")) === "listbox") {
    const texts = await list.getByRole("option").allInnerTexts();
    return texts.map((o) => o.replace(/\s*Previous$/, ""));
  }
  if ((await list.evaluate((el) => el.tagName)) === "SELECT") {
    return list.locator("option").allTextContents();
  }
  return optionTexts(list);
}

test("Confirm someone who can change statuses but not manage the roster changes one in the officer table, from a list in Account types' order with Alumni last", async ({
  page,
}, testInfo) => {
  const t = tag();
  const place = 5000 + Math.floor(Math.random() * 100_000);
  const types = [
    await typeAt(`Zulu${t}`, place),
    await typeAt(`Mike${t}`, place + 1),
    await typeAt(`Alpha${t}`, place + 2),
  ];
  const officer = await officerWith("change-a-members-status");
  const pat = await makeMember({ lastName: `Sts${t}`, typeId: types[0]!.id });
  const who = full(`Sts${t}`);
  await signInAndOpen(page, officer, t);

  let status: Locator;
  if (isPhone(page)) {
    await click(row(page, who).getByRole("checkbox"));
    await click(page.getByRole("button", { name: "Edit…" }));
    const dialog = page.getByRole("dialog");
    await pick(dialog.getByRole("combobox", { name: "Field" }), "Status");
    status = dialog.getByRole("combobox", { name: "Status" });
  } else {
    await startEditing(page);
    await expect(await cell(page, who, "Email")).toHaveAttribute(
      "aria-readonly",
      "true",
    );
    status = await openChoice(page, who, "Status");
  }
  // The blank "—" entry is no type: a status can't be taken away.
  const options = (await optionsOf(status))
    .map((o) => o.trim())
    .filter((o) => o !== "—");
  expect(options.filter((o) => o.includes(t))).toEqual(
    types.map((type) => type.name),
  );
  // The seeded Alumni type comes third in Account types, and is listed last.
  expect(options.at(-1)).toBe(seedAccountTypes.alumni.name);
  if (isPhone(page)) await pick(status, types[2]!.name);
  else await click(option(status, types[2]!.name));
  await shot(page, testInfo, "status-alumni-last");
  if (isPhone(page)) {
    await click(page.getByRole("button", { name: "Edit 1 member" }));
    await expect(page.getByText("Updated 1 member.")).toBeVisible();
  } else {
    await click(saveButton(page));
    await expect(page.getByText("Saved.")).toBeVisible();
  }
  expect(await statusNow(pat.id, THIS_TERM)).toBe(types[2]!.id);
  expect(await auditFor(pat.id, officer.id)).toHaveLength(1);
});

test("Confirm an officer whose only Membership permission is Change a member's status opens Membership on the Members tab, with Status and nothing that needs another permission or graduates anyone", async ({
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Only${t}`);
  const officer = await officerWith("change-a-members-status");
  await makeMember({ lastName: `Only${t}`, typeId: type.id });
  const name = full(`Only${t}`);

  await signIn(page.context(), officer.email);
  await page.goto("/");
  await click(
    (await openMenu(page)).getByRole("link", {
      name: "Membership",
      exact: true,
    }),
  );
  await expect(page).toHaveURL(/\/members\/manage$/);
  await expect(page.getByRole("tab", { name: /^Members/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  for (const tab of [/^Invitations/, /^Removed/]) {
    await expect(page.getByRole("tab", { name: tab })).toHaveCount(0);
  }
  // A link when someone may do one kind of import, a button opening a menu when
  // they may do both. The whole name, so a member called "Importer" never is.
  await expect(control(main(page), /^Import$/)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Invite someone" }),
  ).toHaveCount(0);

  await openTable(page, t);
  await click(
    row(page, name).getByRole("button", { name: `More for ${name}` }),
  );
  await expect(page.getByRole("menuitem")).toHaveText(
    isPhone(page) ? ["View profile", "Edit details"] : ["View profile"],
  );
  if (isPhone(page)) {
    await click(page.getByRole("menuitem", { name: "Edit details" }));
    await expect(page.getByRole("combobox", { name: "Status" })).toBeVisible();
    await expect(main(page).getByRole("textbox")).toHaveCount(0);
    await expect(main(page).getByRole("combobox")).toHaveCount(1);
    await openTable(page, t);
  } else {
    await page.keyboard.press("Escape");
    await startEditing(page);
    await expect(await cell(page, name, "Status")).not.toHaveAttribute(
      "aria-readonly",
      "true",
    );
    for (const column of STARTING_COLUMNS.filter((c) => c !== "Status")) {
      await expect(await cell(page, name, column), column).toHaveAttribute(
        "aria-readonly",
        "true",
      );
    }
    await click(page.getByRole("button", { name: "Done" }));
  }

  await click(row(page, name).getByRole("checkbox"));
  await expect(page.getByRole("button", { name: "Edit…" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Graduat/ })).toHaveCount(0);
  await shot(page, testInfo, "status-only-bulk-bar");
  await click(page.getByRole("button", { name: "Edit…" }));
  const fields = await optionsOf(
    page.getByRole("dialog").getByRole("combobox", { name: "Field" }),
  );
  expect(fields.filter((o) => o !== "Choose a field")).toEqual(["Status"]);

  for (const address of [
    "/members/invitations",
    "/members/removed",
    "/members/import",
  ]) {
    await page.goto(address);
    await expect(
      page.getByText("You don't have access."),
      address,
    ).toBeVisible();
  }
});

test("Confirm Edit… sets a field for every selected member who doesn't already have it, says Updated 3 members., and audits each change", async ({
  page,
}, testInfo) => {
  const t = tag();
  const from = await makeAccountType(`From${t}`);
  const to = await makeAccountType(`To${t}`);
  const officer = await officerWith(
    "manage-the-roster",
    "change-a-members-status",
  );
  const changing = await Promise.all(
    ["A", "B", "C"].map((n) =>
      makeMember({ lastName: `${n}${t}`, typeId: from.id }),
    ),
  );
  const already = await makeMember({ lastName: `D${t}`, typeId: to.id });
  await signInAndOpen(page, officer, t);
  for (const who of [...changing, already]) {
    await click(row(page, full(who.lastName)).getByRole("checkbox"));
  }
  await expect(page.getByText("4 selected")).toBeVisible();
  await click(page.getByRole("button", { name: "Edit…" }));
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Edit 4 members" }),
  ).toBeVisible();
  await pick(dialog.getByRole("combobox", { name: "Field" }), "Status");
  await pick(dialog.getByRole("combobox", { name: "Status" }), to.name);
  const affected = dialog.getByRole("group", { name: "Affected members" });
  await expect(affected).toBeVisible();
  for (const who of changing) {
    const line = affected.getByRole("listitem").filter({
      hasText: full(who.lastName),
    });
    await expect(line).toContainText(`${from.name}, then ${to.name}`);
  }
  await expect(affected.getByText(full(already.lastName))).toHaveCount(0);
  const unchanged = dialog.getByRole("group", {
    name: "1 person doesn't change",
  });
  await expect(unchanged).toContainText(full(already.lastName));
  await expect(unchanged).toContainText(`Already ${to.name}`);
  await expect(dialog.getByText(/1 already has it\./)).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Edit 4 members" }),
  ).toHaveCount(0);
  await shot(page, testInfo, "edit-many");
  await click(dialog.getByRole("button", { name: "Edit 3 members" }));

  await expect(page.getByText("Updated 3 members.")).toBeVisible();
  for (const who of changing) {
    expect(await statusNow(who.id, THIS_TERM)).toBe(to.id);
    expect((await auditFor(who.id, officer.id)).length).toBeGreaterThan(0);
  }
  expect(await auditFor(already.id, officer.id)).toHaveLength(0);
});

test("Confirm Edit… offers no Status change without Change a member's status, and HQ refuses one sent after the permission is taken away", async ({
  page,
}) => {
  const t = tag();
  const from = await makeAccountType(`From${t}`);
  const to = await makeAccountType(`To${t}`);
  const officer = await officerWith(
    "manage-the-roster",
    "change-a-members-status",
  );
  const pat = await makeMember({ lastName: `Bulk${t}`, typeId: from.id });
  const open = async () => {
    await openTable(page, t);
    await click(row(page, full(`Bulk${t}`)).getByRole("checkbox"));
    await click(page.getByRole("button", { name: "Edit…" }));
    return page.getByRole("dialog");
  };
  await signIn(page.context(), officer.email);
  let dialog = await open();
  await pick(dialog.getByRole("combobox", { name: "Field" }), "Status");
  await pick(dialog.getByRole("combobox", { name: "Status" }), to.name);
  await revoke(officer.id, "change-a-members-status");
  const answered = page.waitForResponse((r) => r.request().method() === "POST");
  await click(dialog.getByRole("button", { name: /^Edit 1 member/ }));
  await answered;
  expect(await statusNow(pat.id, THIS_TERM)).toBe(from.id);
  await expect(page.getByText(/^Updated 1 member/)).toHaveCount(0);

  dialog = await open();
  const field = dialog.getByRole("combobox", { name: "Field" });
  if ((await field.evaluate((el) => el.tagName)) !== "SELECT") {
    await click(field);
  }
  // Left out of the list, or listed and disabled.
  await expect(page.getByRole("option", { name: "Phone" })).toBeAttached();
  await expect(
    page.getByRole("option", { name: "Status", disabled: false }),
  ).toHaveCount(0);
});

test("Confirm ticking the header checkbox selects the page and Select all selects every member the search finds", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const type = await makeAccountType(`Type${t}`);
  const officer = await officerWith("manage-the-roster");
  await makeMany(`Many${t}`, 60, type.id);
  await signInAndOpen(page, officer, t);
  await expect(page.getByText("1–50 of 60")).toBeVisible();
  await click(main(page).getByRole("columnheader").getByRole("checkbox"));
  await expect(page.getByText("50 selected")).toBeVisible();
  await click(control(page, "Select all 60"));
  await expect(page.getByText("60 selected")).toBeVisible();
  await shot(page, testInfo, "select-all");
  await click(control(page, "Clear"));
  await expect(page.getByText(/\d+ selected/)).toHaveCount(0);
  await expect(
    main(page).getByRole("columnheader").getByRole("checkbox"),
  ).not.toBeChecked();
});

test("Confirm the bulk bar says how many selected rows a search hides, and Clear empties the selection", async ({
  page,
}) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const type = await makeAccountType(`Type${t}`);
  const officer = await officerWith("manage-the-roster");
  const [a, b] = await Promise.all(
    ["A", "B"].map((n) =>
      makeMember({ lastName: `${n}${t}`, typeId: type.id }),
    ),
  );
  await signInAndOpen(page, officer, t);
  await click(row(page, full(a.lastName)).getByRole("checkbox"));
  await click(row(page, full(b.lastName)).getByRole("checkbox"));
  await expect(page.getByText("2 selected")).toBeVisible();
  await expect(page.getByText(/not shown/)).toHaveCount(0);
  await searchField(page).fill(`A${t}`);
  await expect(row(page, full(b.lastName))).toHaveCount(0);
  await expect(page.getByText("2 selected")).toBeVisible();
  await expect(page.getByText("1 not shown")).toBeVisible();
  await click(control(page, "Clear"));
  await expect(page.getByText(/\d+ selected/)).toHaveCount(0);
  await searchField(page).fill(t);
  await expect(
    row(page, full(b.lastName)).getByRole("checkbox"),
  ).not.toBeChecked();
});

test("Confirm Edit… lists the first 10 members who change, Show more reveals the rest, and an empty value reads Empty, then the new one", async ({
  page,
}) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const type = await makeAccountType(`Type${t}`);
  const officer = await officerWith(...ALL);
  const people = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      makeMember({
        lastName: `P${String(i).padStart(2, "0")}${t}`,
        typeId: type.id,
      }),
    ),
  );
  await signInAndOpen(page, officer, t);
  await click(main(page).getByRole("columnheader").getByRole("checkbox"));
  await expect(page.getByText("12 selected")).toBeVisible();
  await click(page.getByRole("button", { name: "Edit…" }));
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Edit 12 members" }),
  ).toBeVisible();
  await pick(dialog.getByRole("combobox", { name: "Field" }), "Phone");
  await dialog.getByRole("textbox", { name: "Phone" }).fill("6195550123");
  const affected = dialog.getByRole("group", { name: "Affected members" });
  await expect(affected.getByRole("listitem")).toHaveCount(10);
  await expect(
    affected.getByText("Empty, then +1 (619) 555-0123").first(),
  ).toBeVisible();
  await expect(dialog.getByText(/doesn't change|don't change/)).toHaveCount(0);
  await click(affected.getByRole("button", { name: "Show more" }));
  await expect(affected.getByRole("listitem")).toHaveCount(people.length);
  await expect(
    dialog.getByRole("button", { name: "Edit 12 members" }),
  ).toBeEnabled();
});

test("Confirm Edit… disables its button when nobody changes and lists them all as already having the value", async ({
  page,
}) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const to = await makeAccountType(`To${t}`);
  const officer = await officerWith(...ALL);
  await Promise.all(
    ["A", "B"].map((n) => makeMember({ lastName: `${n}${t}`, typeId: to.id })),
  );
  await signInAndOpen(page, officer, t);
  await click(main(page).getByRole("columnheader").getByRole("checkbox"));
  await click(page.getByRole("button", { name: "Edit…" }));
  const dialog = page.getByRole("dialog");
  await pick(dialog.getByRole("combobox", { name: "Field" }), "Status");
  await pick(dialog.getByRole("combobox", { name: "Status" }), to.name);
  await expect(dialog.getByText("2 people don't change")).toBeVisible();
  await expect(dialog.getByText(`Already ${to.name}`).first()).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Edit 0 members" }),
  ).toBeDisabled();
});

test("Confirm choosing All in Rows per page shows the whole filtered list on one page, and the choice is remembered", async ({
  browser,
  page,
}, testInfo) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const type = await makeAccountType(`Type${t}`);
  const officer = await officerWith("manage-the-roster");
  await makeMany(`Page${t}`, 300, type.id);
  await signInAndOpen(page, officer, t);
  const rows = main(page)
    .getByRole("row")
    .filter({ hasText: `Page${t}` });
  await expect(rows).toHaveCount(50);
  const saved = nextSave(page);
  await pick(page.getByRole("combobox", { name: "Rows per page" }), "All");
  // A few hundred rows draw in reasonable time, and the last is usable.
  await expect(rows).toHaveCount(300, { timeout: 10_000 });
  await expect(page.getByText("1–300 of 300")).toBeVisible();
  await expect(page.getByRole("button", { name: "Next" })).toBeDisabled();
  await expect(grid(page)).toHaveAttribute("aria-rowcount", "301");
  const last = await cell(page, `Pat Page${t}299`, "Email");
  await click(last);
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  await shot(page, testInfo, "all-rows");
  await saved;

  // Every page a test is left on, or goes to, is scanned for accessibility,
  // and scanning hundreds of rows takes longer than the test has. The table
  // was scanned in full with 50 rows, so this one is left showing one row, and
  // the choice is looked for in a browser of its own, which isn't scanned.
  await searchField(page).fill(`Page${t}299`);
  await expect(rows).toHaveCount(1);
  const other = await browser.newContext({ ...testInfo.project.use });
  await signIn(other, officer.email);
  const again = await other.newPage();
  await openTable(again, t);
  await expect(
    main(again)
      .getByRole("row")
      .filter({ hasText: `Page${t}` }),
  ).toHaveCount(300, { timeout: 10_000 });
  await other.close();
});

test("Confirm an officer who can also invite reaches Invitations from the Members tab", async ({
  page,
}) => {
  const officer = await officerWith(
    "manage-the-roster",
    "invite-and-import-members",
  );
  await signInAndOpen(page, officer);
  await click(page.getByRole("tab", { name: /^Invitations/ }));
  await expect(page).toHaveURL(new RegExp(`${INVITATIONS}$`));
});

test("Confirm Membership's table scrolls inside its box, never the whole page, on a tablet and a narrow desktop", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own widths");
  const officer = await officerWith(...ALL);
  await signIn(page.context(), officer.email);
  for (const width of [768, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await openTable(page);
    expect
      .soft(await sidewaysScroll(page), `the page at ${width}px`)
      .toBeLessThanOrEqual(0);
    const inBox = await grid(page).evaluate((table) => {
      for (let at = table.parentElement; at; at = at.parentElement) {
        if (at.tagName === "MAIN") break;
        const scrolls = /auto|scroll/.test(getComputedStyle(at).overflowX);
        if (scrolls && at.scrollWidth > at.clientWidth) return true;
      }
      return false;
    });
    expect.soft(inBox, `the table scrolls in its box at ${width}px`).toBe(true);
    await shot(page, testInfo, `membership-table-${width}`);
  }
});

test("Confirm a row whose positions someone else changed meanwhile says what they hold now while the other rows save, and saving again saves the officer's choice over it", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const officer = await officerWith(...ALL);
  const [mine, theirs] = await getDb()
    .insert(positions)
    .values(
      [`Picked ${t}`, `Given ${t}`].map((name) => ({
        groupId: seedGroups.service.id,
        name,
      })),
    )
    .returning({ id: positions.id });
  const clashed = await makeMember({ lastName: `Cla${t}` });
  const other = await makeMember({ lastName: `Oth${t}` });
  await signInAndOpen(page, officer, t);
  await startEditing(page);
  await tickIn(page, full(`Cla${t}`), "Position", [`Picked ${t}`]);
  await typeIn(page, full(`Oth${t}`), "Phone", "619-555-0199");

  // Another officer gives them a position while the table is open.
  await query(
    "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
    [theirs!.id, clashed.id, THIS_TERM],
  );
  await click(saveButton(page));

  await expect(
    page.getByText("1 row wasn't saved.", { exact: true }),
  ).toBeVisible();
  const said = `Changed by another officer. Current: Given ${t}.`;
  // The name keeps its capital letter and the message is word for word.
  await expect(
    main(page).getByRole("link", {
      name: `${full(`Cla${t}`)}: ${said}`,
      exact: true,
    }),
  ).toBeVisible();
  const chosen = await cell(page, full(`Cla${t}`), "Position");
  await expect(chosen).toHaveAttribute("aria-invalid", "true");
  await expect(chosen).toHaveAccessibleDescription(said);
  await expect(
    row(page, full(`Oth${t}`)).locator('[aria-invalid="true"]'),
  ).toHaveCount(0);
  await shot(page, testInfo, "row-positions-changed");
  await expect
    .poll(async () => (await memberNow(other.id)).phone)
    .toBe("+1 (619) 555-0199");
  const held = () =>
    query(
      "select position_id from position_holders where member_id = $1 and position_id = any($2)",
      [clashed.id, [mine!.id, theirs!.id]],
    );
  expect(await held()).toEqual([{ position_id: theirs!.id }]);

  // The officer's choice is still in the cell.
  await expect(chosen).toHaveAccessibleName(
    new RegExp(`^Picked ${t},? changed$`),
  );
  await click(saveButton(page));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit table" })).toBeVisible();
  expect(await held()).toEqual([{ position_id: mine!.id }]);
});

/**
 * A member with no position, another whose address is taken, and two positions:
 * the one the officer picks and the one someone else gives them meanwhile.
 */
async function positionsAndTakenAddress() {
  const t = tag();
  const officer = await officerWith(...ALL);
  const [mine, theirs] = await getDb()
    .insert(positions)
    .values(
      [`Picked ${t}`, `Given ${t}`].map((name) => ({
        groupId: seedGroups.service.id,
        name,
      })),
    )
    .returning({ id: positions.id });
  const member = await makeMember({ lastName: `Two${t}` });
  const other = await makeMember({ lastName: `Has${t}` });
  return {
    t,
    officer,
    member,
    name: full(`Two${t}`),
    picked: `Picked ${t}`,
    mine: mine!.id,
    theirs: theirs!.id,
    taken: other.email,
    free: `free-${t}@example.test`,
    refusal: `Changed by another officer. Current: Given ${t}.`,
    giveMeanwhile: () =>
      query(
        "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
        [theirs!.id, member.id, THIS_TERM],
      ),
    held: async () =>
      (
        await query(
          "select position_id from position_holders where member_id = $1 and position_id = any($2)",
          [member.id, [mine!.id, theirs!.id]],
        )
      ).map((r) => r.position_id),
  };
}

test("Confirm in the table, after a save refused for a taken email, positions someone else changed meanwhile are still refused, and saving once more saves the officer's choice", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const w = await positionsAndTakenAddress();
  await signInAndOpen(page, w.officer, w.t);
  await startEditing(page);
  const position = () => cell(page, w.name, "Position");
  const email = () => cell(page, w.name, "Email");
  await tickIn(page, w.name, "Position", [w.picked]);
  await typeIn(page, w.name, "Email", w.taken);

  await w.giveMeanwhile();
  await click(saveButton(page));
  await expect(await email()).toHaveAttribute("aria-invalid", "true");
  expect(await w.held()).toEqual([w.theirs]);

  await typeIn(page, w.name, "Email", w.free);
  await click(saveButton(page));
  await expect(await position()).toHaveAccessibleDescription(w.refusal);
  await shot(page, testInfo, "row-refused-again");
  expect(await w.held()).toEqual([w.theirs]);
  await expect(await position()).toHaveAccessibleName(
    new RegExp(`^${w.picked},? changed$`),
  );

  await click(saveButton(page));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect(await w.held()).toEqual([w.mine]);
  expect((await memberNow(w.member.id)).email).toBe(w.free);
});

test("Confirm on a member's edit page, after a save refused for a taken email, positions someone else changed meanwhile are still refused, and saving once more saves the officer's choice", async ({
  page,
}, testInfo) => {
  const w = await positionsAndTakenAddress();
  await signIn(page.context(), w.officer.email);
  await page.goto(`${TABLE}/${w.member.id}`);
  await expect(
    page.getByRole("heading", { name: `Edit ${w.name}`, level: 1 }),
  ).toBeVisible();
  const email = page.getByRole("textbox", { name: "Email" });
  const save = page.getByRole("button", { name: "Save changes" });
  await pick(page.getByRole("combobox", { name: "Position" }), w.picked);
  await page.keyboard.press("Escape");
  await email.fill(w.taken);

  await w.giveMeanwhile();
  await click(save);
  await expect(email).toHaveAttribute("aria-invalid", "true");
  expect(await w.held()).toEqual([w.theirs]);

  await email.fill(w.free);
  await click(save);
  await expect(main(page).getByText(w.refusal).first()).toBeVisible();
  await shot(page, testInfo, "edit-page-refused-again");
  expect(await w.held()).toEqual([w.theirs]);
  await expect(
    page.getByRole("button", { name: `Remove ${w.picked}` }),
  ).toBeVisible();

  await click(save);
  await expect(page).toHaveURL(new RegExp(`${TABLE}([?].*)?$`));
  expect(await w.held()).toEqual([w.mine]);
  expect((await memberNow(w.member.id)).email).toBe(w.free);

  // Going back to the saved form, neither refusal is still on it.
  await expect(
    page.getByRole("heading", { name: "Membership", level: 1 }),
  ).toBeVisible();
  await page.goBack();
  await expect(
    page.getByRole("heading", { name: `Edit ${w.name}`, level: 1 }),
  ).toBeVisible();
  await expect(email).toHaveValue(w.free);
  await expect(main(page).getByText(w.refusal)).toHaveCount(0);
  await expect(main(page).locator('[aria-invalid="true"]')).toHaveCount(0);
});

test("Confirm going Back to a member's edit page after saving a new position shows it, and changing the position again saves", async ({
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Only a phone's row menu opens the edit page.");
  const t = tag();
  const officer = await officerWith(...ALL);
  const [first, second] = await getDb()
    .insert(positions)
    .values(
      [`First ${t}`, `Second ${t}`].map((name) => ({
        groupId: seedGroups.service.id,
        name,
      })),
    )
    .returning({ id: positions.id });
  const member = await makeMember({ lastName: `Back${t}` });
  const name = full(`Back${t}`);
  const held = async () =>
    (
      await query(
        "select position_id from position_holders where member_id = $1 and term_id = $2",
        [member.id, THIS_TERM],
      )
    ).map((r) => r.position_id);
  const heading = page.getByRole("heading", {
    name: `Edit ${name}`,
    level: 1,
  });
  const position = page.getByRole("combobox", { name: "Position" });
  const chosen = (which: string) =>
    page.getByRole("button", { name: `Remove ${which} ${t}` });
  const save = page.getByRole("button", { name: "Save changes" });
  const saved = page.getByText("Saved.", { exact: true });
  const table = new RegExp(`${TABLE}([?].*)?$`);

  await signInAndOpen(page, officer, t);
  await click(row(page, name).getByRole("button"));
  await click(page.getByRole("menuitem", { name: "Edit details" }));
  await expect(heading).toBeVisible();
  await pick(position, `First ${t}`);
  await click(save);
  await expect(saved).toBeVisible();
  await expect(page).toHaveURL(table);
  expect(await held()).toEqual([first!.id]);
  // So the next "Saved." can only be the second save's. A message stays while
  // the pointer rests on it, as it may where Save was clicked, so move it off.
  await page.mouse.move(0, 0);
  await expect(saved).toHaveCount(0, { timeout: 15_000 });

  await page.goBack();
  await expect(heading).toBeVisible();
  await expect(chosen("First")).toBeVisible();
  await click(chosen("First"));
  await pick(position, `Second ${t}`);
  await expect(chosen("Second")).toBeVisible();
  await click(save);
  await expect(saved).toBeVisible();
  await expect(page).toHaveURL(table);
  await expect(page.getByText("Changed by another officer.")).toHaveCount(0);
  await shot(page, testInfo, "saved-again-after-going-back");
  expect(await held()).toEqual([second!.id]);
});

// --- Column widths ----------------------------------------------------------

// The starting widths below are the design's, padding included. Room left over
// in the box is shared out until the officer resizes a column, so a test that
// expects a starting width gives columns that are wider than their box: the
// starting set is at the desktop width, and WIDE_COLUMNS is too.
const NAME_WIDTH = 222;
const STATUS_WIDTH = 188;
const PNM_WIDTH = 110;
const EMAIL_WIDTH = 196;
const STEP = 16;

const near = (at: Locator, width: number) =>
  expect
    .poll(async () => Math.abs((await widthOf(at)) - width), {
      message: `a width of ${width}px`,
    })
    .toBeLessThanOrEqual(1);

/** Gives an officer these columns after Name, as Columns would have saved them. */
const giveColumns = (officerId: string, columns: string[]) =>
  query(
    `insert into officer_table_views (member_id, columns) values ($1, $2)
     on conflict (member_id) do update set columns = excluded.columns`,
    [officerId, JSON.stringify(columns)],
  );

/** Email first, so it's on screen, with enough after it to leave no room. */
const WIDE_COLUMNS = [
  "email",
  "status",
  "position",
  "pnm-class",
  "phone",
  "last-signed-in",
];

const RESIZE_ONLY = "Phones don't resize columns.";

test("Confirm dragging a column's edge widens only that column, keeps the width for that officer alone, and Reset puts it back", async ({
  browser,
  page,
}, testInfo) => {
  test.skip(isPhone(page), RESIZE_ONLY);
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  const other = await officerWith("manage-the-roster");
  await makeMember({ lastName: `Wid${t}` });
  await signInAndOpen(page, officer, t);
  await near(header(page, "Name"), NAME_WIDTH);
  await near(header(page, "Status"), STATUS_WIDTH);
  const emailAt = (await header(page, "Email").boundingBox())!.x;

  const saved = nextSave(page);
  await dragEdge(page, "Status", 60);
  await near(header(page, "Status"), STATUS_WIDTH + 60);
  await near(header(page, "Name"), NAME_WIDTH);
  await near(header(page, "PNM class"), PNM_WIDTH);
  // The ones after it slide along.
  expect(
    Math.abs((await header(page, "Email").boundingBox())!.x - emailAt - 60),
  ).toBeLessThanOrEqual(1);
  await saved;
  await shot(page, testInfo, "column-resized");

  // Every load of the test's own page is scanned for accessibility, which takes
  // seconds each time, and the later loads show the same table with another
  // width. So the table is scanned here, and looked at again in browsers of
  // their own, which aren't scanned and hold nothing from this one.
  const opened = async (who: { email: string }) => {
    const context = await browser.newContext({ ...testInfo.project.use });
    await signIn(context, who.email);
    const fresh = await context.newPage();
    await openTable(fresh, t);
    return fresh;
  };

  // Kept with the account, not in this browser.
  const again = await opened(officer);
  await near(header(again, "Status"), STATUS_WIDTH + 60);

  // A column taken off and shown again has the width it had.
  let panel = await openPanel(again, "Columns");
  const status = panel.getByRole("checkbox", { name: "Status", exact: true });
  await click(status);
  await expect(header(again, "Status")).toHaveCount(0);
  await click(status);
  await closePanel(again);
  await near(header(again, "Status"), STATUS_WIDTH + 60);
  await again.context().close();

  const theirs = await opened(other);
  await near(header(theirs, "Status"), STATUS_WIDTH);
  await theirs.context().close();

  const last = await opened(officer);
  panel = await openPanel(last, "Columns");
  await click(control(panel, "Reset to the starting columns"));
  await closePanel(last);
  await near(header(last, "Status"), STATUS_WIDTH);
  await openTable(last, t);
  await near(header(last, "Status"), STATUS_WIDTH);
  await last.context().close();
});

test("Confirm dragging a column's edge past the right of the table scrolls the table along, and a drag that stops inside it scrolls nothing", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), RESIZE_ONLY);
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  await makeMember({ lastName: `Far${t}` });
  // So few columns fill the box exactly, the last one's edge near its right.
  await giveColumns(officer.id, ["email", "status"]);
  await signInAndOpen(page, officer, t);
  const column = header(page, "Status");
  const start = (await settledBox(column)).width;
  const scrolled = () =>
    grid(page).evaluate((el) => el.parentElement!.scrollLeft);
  const outer = await grid(page).evaluate((el) =>
    el.parentElement!.getBoundingClientRect().toJSON(),
  );
  expect(
    page.viewportSize()!.width,
    "there's window past the table to drag into",
  ).toBeGreaterThan(outer.right + 10);

  let edge = await edgeOf(page, "Status");
  const inside = outer.right - 6;
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  await page.mouse.move(inside, edge.y, { steps: 8 });
  for (let i = 0; i < 6; i++) {
    await page.mouse.move(inside - (i % 2), edge.y);
  }
  await page.mouse.move(inside, edge.y);
  await near(column, start + inside - edge.x);
  expect(await scrolled()).toBe(0);
  await page.mouse.up();
  expect(await scrolled()).toBe(0);

  // To the end, where the edge is clear of the column of each row's menu.
  await grid(page).evaluate((el) => {
    el.parentElement!.scrollLeft = el.parentElement!.scrollWidth;
  });
  const before = await scrolled();
  const width = await widthOf(column);
  edge = await edgeOf(page, "Status");
  const past = outer.right + 8;
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  // The table moves on as the pointer does, so it's kept moving out there.
  let moves = 0;
  await expect
    .poll(
      async () => {
        await page.mouse.move(past + (moves++ % 2), edge.y);
        return scrolled();
      },
      { message: "the table scrolls along", intervals: [50] },
    )
    .toBeGreaterThan(before + 150);
  await shot(page, testInfo, "drag-scrolls-table");
  await page.mouse.up();
  // The column widened by what the table scrolled, not just by the pointer.
  expect(await widthOf(column)).toBeGreaterThan(width + past - edge.x + 100);
});

test("Confirm a column dragged to its widest stops the table scrolling, so dragging back narrows it at once", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), RESIZE_ONLY);
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  await makeMember({ lastName: `Max${t}` });
  // Wide columns on both sides, so Status has plenty left to scroll to.
  await query(
    "insert into officer_table_views (member_id, columns, widths) values ($1, $2, $3)",
    [
      officer.id,
      JSON.stringify(["email", "status", "position", "phone", "pnm-class"]),
      JSON.stringify({ email: 600, position: 500, phone: 500 }),
    ],
  );
  await signInAndOpen(page, officer, t);
  const column = header(page, "Status");
  await settledBox(column);
  const scrolled = () =>
    grid(page).evaluate((el) => el.parentElement!.scrollLeft);
  const outer = await grid(page).evaluate((el) =>
    el.parentElement!.getBoundingClientRect().toJSON(),
  );
  expect(
    page.viewportSize()!.width,
    "there's window past the table to drag into",
  ).toBeGreaterThan(outer.right + 10);
  // Its edge near the right of the table, clear of each row's menu.
  const to = (await edgeOf(page, "Status")).x - (outer.right - 80);
  await grid(page).evaluate((el, by) => {
    el.parentElement!.scrollLeft += by;
  }, to);

  const edge = await edgeOf(page, "Status");
  const past = outer.right + 8;
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  let moves = 0;
  const moveOn = () => page.mouse.move(past + (moves++ % 2), edge.y);
  await expect
    .poll(
      async () => {
        await moveOn();
        return widthOf(column);
      },
      { message: "the column reaches its widest", intervals: [50] },
    )
    .toBeGreaterThan(639);
  const atWidest = await scrolled();
  const left = await grid(page).evaluate(
    (el) =>
      el.parentElement!.scrollWidth -
      el.parentElement!.clientWidth -
      el.parentElement!.scrollLeft,
  );
  expect(left, "there's still table to scroll to").toBeGreaterThan(400);

  for (let i = 0; i < 25; i++) await moveOn();
  // One step of the scroll may still land after the column is full.
  expect((await scrolled()) - atWidest).toBeLessThanOrEqual(16);

  await page.mouse.move(past - 60, edge.y);
  await expect
    .poll(() => widthOf(column), { message: "dragging back narrows it" })
    .toBeLessThanOrEqual(600);
  await shot(page, testInfo, "column-narrowed-from-widest");
  await page.mouse.up();
});

test("Confirm dragging, double-clicking or clicking a column's edge never sorts, and Escape during a drag puts the width back", async ({
  page,
}) => {
  test.skip(isPhone(page), RESIZE_ONLY);
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  await makeMember({ lastName: `Aa${t}` });
  await makeMember({ lastName: `Bb${t}` });
  const names = [full(`Aa${t}`), full(`Bb${t}`)];
  await signInAndOpen(page, officer, t);
  const position = header(page, "Position");
  const unsorted = async () => {
    await expect(position).toHaveAttribute("aria-sort", "none");
    await expect(header(page, "PNM class")).toHaveAttribute(
      "aria-sort",
      "none",
    );
    expect(await order(page, names)).toEqual(names);
  };
  await unsorted();
  const start = (await settledBox(position)).width;

  // Let go over its own title, then over the next column's.
  await dragEdge(page, "Position", -60);
  await near(position, start - 60);
  await unsorted();
  await dragEdge(page, "Position", 40);
  await near(position, start - 20);
  await unsorted();

  let edge = await edgeOf(page, "Position");
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  await page.mouse.move(edge.x + 50, edge.y, { steps: 5 });
  await near(position, start + 30);
  await page.keyboard.press("Escape");
  await near(position, start - 20);
  await page.mouse.up();
  await near(position, start - 20);
  await unsorted();

  edge = await edgeOf(page, "Position");
  await page.mouse.dblclick(edge.x, edge.y);
  await unsorted();
  await escapeOutsideSearch(page);
  edge = await edgeOf(page, "Position");
  await page.mouse.click(edge.x, edge.y);
  await expect(page.getByRole("menuitem", { name: "Wider" })).toBeVisible();
  await unsorted();
});

test("Confirm double-clicking an edge, the edge's Wider, Narrower and Fit menu, and Shift with the arrows or Enter on a header resize a column, within 80 and 640 pixels", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), RESIZE_ONLY);
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  const email = `a-rather-long-address-that-does-not-fit-${t}@example.test`;
  await makeMember({ lastName: `Fit${t}`, email });
  await giveColumns(officer.id, WIDE_COLUMNS);
  await signInAndOpen(page, officer, t);
  const column = header(page, "Email");
  await near(column, EMAIL_WIDTH);
  expect(await shownWhole(page, email)).toBe(false);

  let edge = await edgeOf(page, "Email");
  await page.mouse.dblclick(edge.x, edge.y);
  await expect.poll(() => shownWhole(page, email)).toBe(true);
  const fitted = await widthOf(column);
  expect(fitted).toBeGreaterThan(EMAIL_WIDTH);
  await shot(page, testInfo, "column-fitted");

  // One click without dragging, for someone who can't drag.
  await escapeOutsideSearch(page);
  edge = await edgeOf(page, "Email");
  await page.mouse.click(edge.x, edge.y);
  const item = (name: string) => page.getByRole("menuitem", { name });
  await click(item("Wider"));
  await near(column, fitted + STEP);
  await click(item("Narrower"));
  await click(item("Narrower"));
  await near(column, fitted - STEP);
  await click(item("Fit"));
  await expect(item("Fit")).toHaveCount(0);
  await near(column, fitted);

  const sort = column.getByRole("button", { name: "Email" });
  await sort.focus();
  await page.keyboard.press("Shift+ArrowRight");
  await near(column, fitted + STEP);
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Shift+ArrowLeft");
  await near(column, fitted - STEP);
  await expect(
    page.getByText(/^Email column, \d+ pixels wide$/),
  ).toBeAttached();
  await page.keyboard.press("Shift+Enter");
  await near(column, fitted);
  await expect(column).toHaveAttribute("aria-sort", "none");

  await dragEdge(page, "Email", -900);
  await near(column, 80);
  await sort.focus();
  for (let i = 0; i < 40; i++) await page.keyboard.press("Shift+ArrowRight");
  await near(column, 640);

  // A width set from the keyboard is kept once the header is left.
  const saved = nextSave(page);
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Tab");
  await saved;
  await openTable(page, t);
  await near(column, 640 - STEP);

  // The first column never takes more than half the box.
  await header(page, "Name").getByRole("button", { name: "Name" }).focus();
  for (let i = 0; i < 40; i++) await page.keyboard.press("Shift+ArrowRight");
  const box = await grid(page).evaluate((el) => el.parentElement!.clientWidth);
  expect(await widthOf(header(page, "Name"))).toBeLessThanOrEqual(box / 2 + 1);
});

test("Confirm on a tablet rows are 44 pixels, a column's edge resizes by dragging or tapping down to 120 pixels, and there is one Save changes button", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own width");
  await page.setViewportSize({ width: 768, height: 1024 });
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  await makeMember({ lastName: `Tab${t}` });
  await giveColumns(officer.id, ["phone", "email", "status"]);
  await signInAndOpen(page, officer, t);
  const name = full(`Tab${t}`);
  expect(
    Math.abs((await row(page, name).boundingBox())!.height - 44),
  ).toBeLessThanOrEqual(1);

  await dragEdge(page, "Phone", -300);
  await near(header(page, "Phone"), 120);
  const edge = await edgeOf(page, "Phone");
  await page.mouse.click(edge.x, edge.y);
  await click(page.getByRole("menuitem", { name: "Wider" }));
  await near(header(page, "Phone"), 120 + STEP);
  await escapeOutsideSearch(page);

  await startEditing(page);
  await typeIn(page, name, "Phone", "619-555-0111");
  await expect(page.getByText("1 unsaved change").first()).toBeVisible();
  await expect(saveButton(page)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Discard" })).toHaveCount(1);
  await shot(page, testInfo, "tablet-editing");
});

// --- Reading a value that doesn't fit ---------------------------------------

/** A member holding positions whose names can't all fit in their column. */
async function holding(t: string, memberId: string) {
  const names = ["Alpha", "Bravo", "Charlie"].map(
    (n) => `${n} coordinator ${t}`,
  );
  const made = await getDb()
    .insert(positions)
    .values(names.map((name) => ({ groupId: seedGroups.service.id, name })))
    .returning({ id: positions.id });
  for (const p of made) {
    await query(
      "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
      [p.id, memberId, THIS_TERM],
    );
  }
  return { names, ids: made.map((p) => p.id) };
}

/**
 * The words drawn after anything showing in a cell, as a count of hidden values
 * is. CSS draws them, so the cell's text doesn't hold what its name leaves out.
 */
const badgesShown = (at: Locator) =>
  at.evaluate((cell) => {
    const edges = cell.getBoundingClientRect();
    return [...cell.querySelectorAll("*")].flatMap((el) => {
      const box = el.getBoundingClientRect();
      const seen =
        el.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        }) &&
        box.width > 0 &&
        box.left >= edges.left - 1 &&
        box.right <= edges.right + 1;
      if (!seen) return [];
      const content = getComputedStyle(el, "::after").content;
      const from = content.match(/^attr\((.+)\)$/);
      return from
        ? [el.getAttribute(from[1]) ?? ""]
        : [content.replace(/^"(.*)"$/, "$1")];
    });
  });

test("Confirm selecting a cell that's cut short shows the whole value, every position included, which Ctrl+C copies and Escape closes", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones show it in a sheet.");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  const email = `a-rather-long-address-that-does-not-fit-${t}@example.test`;
  const member = await makeMember({ lastName: `Cut${t}`, email });
  const held = await holding(t, member.id);
  const name = full(`Cut${t}`);
  await signInAndOpen(page, officer, t);

  const at = await cell(page, name, "Email");
  await expect(at).toHaveAccessibleName(email);
  expect(await shownWhole(page, email)).toBe(false);
  await click(at);
  await expect(at).toBeFocused();
  await expect.poll(() => shownWhole(page, email)).toBe(true);
  await shot(page, testInfo, "cut-off-value");
  await page.keyboard.press("Control+c");
  await expect(page.getByText("Copied.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(email);
  await page.keyboard.press("Escape");
  await expect.poll(() => shownWhole(page, email)).toBe(false);

  const several = await cell(page, name, "Position");
  for (const position of held.names) {
    await expect(several).toHaveAccessibleName(new RegExp(position));
  }
  await expect.poll(() => badgesShown(several)).toContain("+2");
  await click(several);
  for (const position of held.names) {
    await expect
      .poll(() => shownWhole(page, position), { message: position })
      .toBe(true);
  }
});

/**
 * The middle of where a value shown in full lies over this cell, found by some
 * of its words.
 */
async function floatOver(page: Page, words: string, under: Locator) {
  await expect.poll(() => shownWhole(page, words)).toBe(true);
  const float = await page.evaluate((wanted) => {
    const holds = (el: Element) => !!el.textContent?.includes(wanted);
    let at = [...document.querySelectorAll<HTMLElement>("body div")].find(
      (el) =>
        !el.closest('[role="grid"]') &&
        holds(el) &&
        ![...el.children].some(holds) &&
        el.getBoundingClientRect().width > 2,
    );
    while (
      at &&
      !["fixed", "absolute"].includes(getComputedStyle(at).position)
    ) {
      at = at.parentElement ?? undefined;
    }
    return at?.getBoundingClientRect().toJSON();
  }, words);
  expect(float, "the value shown in full").toBeTruthy();
  const cell = (await under.boundingBox())!;
  const left = Math.max(float.left, cell.x);
  const right = Math.min(float.right, cell.x + cell.width);
  const top = Math.max(float.top, cell.y);
  const bottom = Math.min(float.bottom, cell.y + cell.height);
  expect(right - left, "it covers the cell from side to side").toBeGreaterThan(
    8,
  );
  expect(bottom - top, "it covers the cell from top to bottom").toBeGreaterThan(
    8,
  );
  return { x: (left + right) / 2, y: (top + bottom) / 2 };
}

test("Confirm clicking a value shown in full where it covers another cell selects that cell, the row below included, and over its own cell it stays selected or opens", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones show it in a sheet.");
  const t = tag();
  const officer = await officerWith(...ALL);
  const email = `a-rather-long-address-that-does-not-fit-${t}@example.test`;
  const member = await makeMember({ lastName: `Aa${t}`, email });
  await makeMember({ lastName: `Bb${t}` });
  const held = await holding(t, member.id);
  await giveColumns(officer.id, [
    "email",
    "phone",
    "status",
    "position",
    "pnm-class",
    "last-signed-in",
  ]);
  await signInAndOpen(page, officer, t);
  const name = full(`Aa${t}`);
  const below = full(`Bb${t}`);
  const mail = await cell(page, name, "Email");
  const phone = await cell(page, name, "Phone");
  const positions = await cell(page, name, "Position");
  const positionsBelow = await cell(page, below, "Position");
  const clickOver = async (words: string, under: Locator) => {
    const at = await floatOver(page, words, under);
    await page.mouse.click(at.x, at.y);
  };

  await click(mail);
  await clickOver(email, phone);
  await expect(phone).toBeFocused();
  await expect.poll(() => shownWhole(page, email)).toBe(false);

  await click(positions);
  await clickOver(held.names[0]!, positionsBelow);
  await expect(positionsBelow).toBeFocused();

  await click(positions);
  await clickOver(held.names[0]!, positions);
  await expect(positions).toBeFocused();
  await expect.poll(() => shownWhole(page, held.names[2]!)).toBe(true);

  await startEditing(page);
  const field = textField(page, name, "Email");
  // Editing starts with Email selected, where a click would open it.
  await click(await cell(page, below, "Phone"));
  await click(mail);
  await clickOver(email, phone);
  await expect(phone).toBeFocused();
  await expect(field).toHaveCount(0);
  await shot(page, testInfo, "covered-cell-selected");

  await click(mail);
  await clickOver(email, mail);
  await expect(field).toBeVisible();
  await expect(field).toHaveValue(email);
});

/** A member whose paragraph is far taller than a value shown in full gets. */
async function withALongStory(page: Page) {
  const t = tag();
  const field = await makeField("Story", { kind: "paragraph" });
  const officer = await officerWith("manage-the-roster");
  const type = await makeAccountType(`St${t}`.slice(0, 8));
  const member = await makeMember({ lastName: `Aa${t}`, typeId: type.id });
  // Enough rows under it that the table has somewhere to scroll to.
  await makeMany(`Zz${t}`, 30, type.id);
  const lines = Array.from(
    { length: 30 },
    (_, i) => `Line ${String(i + 1).padStart(2, "0")} of ${t}`,
  );
  const story = lines.join("\n");
  await query(
    "insert into profile_answers (member_id, field_id, value) values ($1, $2, $3)",
    [member.id, field.id, story],
  );
  await giveColumns(officer.id, [field.id, "phone", "status"]);
  await signInAndOpen(page, officer, t);
  await expect(
    row(page, full(`Zz${t}029`)),
    "the table has more rows below",
  ).not.toBeInViewport();
  return {
    story,
    last: lines.at(-1)!,
    at: await cell(page, full(`Aa${t}`), field.name),
    under: await cell(page, full(`Zz${t}000`), field.name),
  };
}

/**
 * Where the value shown in full is, and whether these words of it can be read
 * inside it, not scrolled out of sight.
 */
const shownInFull = (page: Page, words: string) =>
  page.evaluate((wanted) => {
    for (const root of document.querySelectorAll<HTMLElement>("body div")) {
      if (root.closest('[role="grid"]')) continue;
      if (!["fixed", "absolute"].includes(getComputedStyle(root).position)) {
        continue;
      }
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const start = node.textContent?.indexOf(wanted) ?? -1;
        if (start < 0) continue;
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, start + wanted.length);
        const text = range.getBoundingClientRect();
        const box = root.getBoundingClientRect();
        if (box.width <= 2) continue;
        return {
          x: box.x + box.width / 2,
          y: box.y + box.height / 2,
          top: box.top,
          bottom: box.bottom,
          read: text.top >= box.top - 1 && text.bottom <= box.bottom + 1,
        };
      }
    }
    return null;
  }, words);

test("Confirm a value taller than it shows scrolls under the mouse wheel without moving the table, and a click on it goes to the cell underneath", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones show it in a sheet.");
  const { story, last, at, under } = await withALongStory(page);
  await click(at);
  await expect.poll(() => shownWhole(page, story)).toBe(true);
  expect((await shownInFull(page, last))!.read).toBe(false);
  const table = await grid(page).boundingBox();

  const value = (await shownInFull(page, last))!;
  await page.mouse.move(value.x, value.y);
  await expect
    .poll(
      async () => {
        await page.mouse.wheel(0, 200);
        return (await shownInFull(page, last))?.read;
      },
      { message: "the end of the value, after turning the wheel" },
    )
    .toBe(true);
  expect(await grid(page).boundingBox(), "the table stayed put").toEqual(table);
  await shot(page, testInfo, "long-value-wheeled");

  const over = await floatOver(page, story, under);
  await page.mouse.click(over.x, over.y);
  await expect(under).toBeFocused();
});

test.describe("on a touch tablet", () => {
  test.use({
    viewport: { width: 768, height: 1024 },
    hasTouch: true,
    isMobile: true,
  });

  test("Confirm on a tablet a value taller than it shows scrolls under a finger without moving the table, and a tap on it goes to the cell underneath", async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop",
      "Sets its own tablet screen, so one run is enough.",
    );
    const { story, last, at, under } = await withALongStory(page);
    // Real touches, sent to Chromium, so a drag scrolls as a finger's would.
    const touches = await page.context().newCDPSession(page);
    const touch = (
      type: "touchStart" | "touchMove" | "touchEnd",
      x = 0,
      y = 0,
    ) =>
      touches.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y }],
      });
    const tap = async (x: number, y: number) => {
      await touch("touchStart", x, y);
      await touch("touchEnd");
    };
    const box = (await at.boundingBox())!;
    await tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(at).toBeFocused();
    await expect.poll(() => shownWhole(page, story)).toBe(true);
    expect((await shownInFull(page, last))!.read).toBe(false);
    const table = await grid(page).boundingBox();

    for (let drag = 0; drag < 8; drag++) {
      const value = await shownInFull(page, last);
      if (!value || value.read) break;
      const from = value.bottom - 20;
      const to = value.top + 20;
      await touch("touchStart", value.x, from);
      for (let step = 1; step <= 8; step++) {
        await touch("touchMove", value.x, from + ((to - from) * step) / 8);
      }
      await touch("touchEnd");
      // Lets the screen draw what the finger did before looking again.
      await page.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          ),
      );
    }
    await expect.soft
      .poll(async () => (await shownInFull(page, last))?.read, {
        message: "the end of the value, after dragging a finger up it",
      })
      .toBe(true);
    expect(await grid(page).boundingBox(), "the table stayed put").toEqual(
      table,
    );
    await shot(page, testInfo, "long-value-dragged");

    const over = await floatOver(page, story, under);
    await tap(over.x, over.y);
    await expect(under).toBeFocused();
  });
});

test("Confirm on a phone tapping a cell that's cut short opens a sheet with the whole value and Copy, a cell that fits does nothing, and columns don't resize", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Tablet and desktop show it over the cell.");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  const email = `a-rather-long-address-that-does-not-fit-${t}@example.test`;
  const type = await makeAccountType(`Ok${t}`.slice(0, 8));
  await makeMember({ lastName: `Cut${t}`, email, typeId: type.id });
  await giveColumns(officer.id, ["email", "status"]);
  await signInAndOpen(page, officer, t);
  const name = full(`Cut${t}`);

  await click(await cell(page, name, "Status"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await click(await cell(page, name, "Email"));
  const sheet = page.getByRole("dialog", { name: "Email" });
  await expect(sheet).toContainText(name);
  await expect(sheet).toContainText(email);
  await shot(page, testInfo, "cut-off-sheet");
  await click(sheet.getByRole("button", { name: "Copy" }));
  await expect(page.getByText("Copied.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(email);
  await closePanel(page);

  await header(page, "Email").scrollIntoViewIfNeeded();
  const before = await widthOf(header(page, "Email"));
  const edge = await edgeOf(page, "Email");
  await page.mouse.click(edge.x, edge.y);
  await expect(page.getByRole("menuitem", { name: "Wider" })).toHaveCount(0);
  expect(await widthOf(header(page, "Email"))).toBe(before);
});

// --- The grid ---------------------------------------------------------------

/** How far the middle of a cell's text is below the middle of the cell. */
const textDrop = (at: Locator, text: string) =>
  at.evaluate((el, wanted) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.includes(wanted)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const words = range.getBoundingClientRect();
      // Skips the copy kept for screen readers.
      if (words.width < 2) continue;
      const box = el.getBoundingClientRect();
      return words.top + words.height / 2 - (box.top + box.height / 2);
    }
    return Number.NaN;
  }, text);

test("Confirm every row is 36 pixels and nothing moves when editing starts, a locked email included", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const officer = await officerWith(...ALL);
  const locked = await makeMember({ lastName: `Still${t}`, signIn: true });
  await signInAndOpen(page, officer, t);
  const name = full(`Still${t}`);
  const at = await cell(page, name, "Email");
  const before = await settledBox(at);
  expect(Math.abs(before.height - 36)).toBeLessThanOrEqual(1);
  const dropBefore = await textDrop(at, locked.email);
  expect(Math.abs(dropBefore)).toBeLessThanOrEqual(1);

  await startEditing(page);
  await expect(at).toHaveAttribute("aria-readonly", "true");
  const after = (await at.boundingBox())!;
  for (const side of ["x", "y", "width", "height"] as const) {
    expect(Math.abs(after[side] - before[side]), side).toBeLessThanOrEqual(1);
  }
  expect(
    Math.abs((await textDrop(at, locked.email)) - dropBefore),
  ).toBeLessThanOrEqual(1);
  await shot(page, testInfo, "nothing-moves");
});

test("Confirm opening Position by click, Enter or a second click never takes a position off, and one unticked is only gone after Save changes", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const officer = await officerWith(...ALL);
  const member = await makeMember({ lastName: `Keep${t}` });
  const held = await holding(t, member.id);
  const first = held.names[0]!;
  const name = full(`Keep${t}`);
  const holds = async () =>
    (
      await query(
        "select position_id from position_holders where member_id = $1 and term_id = $2",
        [member.id, THIS_TERM],
      )
    ).length;
  await signInAndOpen(page, officer, t);
  await startEditing(page);
  const at = await cell(page, name, "Position");
  const dialog = cellDialog(page, name, "Position");
  const unchanged = async () => {
    for (const position of held.names) {
      await expect(at).toHaveAccessibleName(new RegExp(position));
    }
    await expect(at).not.toHaveAccessibleName(/changed/);
    await expect(page.getByText(/unsaved change/)).toHaveCount(0);
  };

  await click(at);
  await expect(dialog).toBeVisible();
  // Nothing is highlighted, so Enter closes the list instead of unticking.
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await unchanged();

  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.type(first);
  await page.keyboard.press("Enter");
  await expect(
    dialog.getByRole("option", { name: first, selected: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await unchanged();

  await at.dblclick();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("Delete");
  await unchanged();

  await click(at);
  const options = () => dialog.getByRole("option").allInnerTexts();
  const listed = await options();
  await click(dialog.getByRole("option", { name: first }));
  // It stays where it was, and the list says what will happen.
  expect(await options()).toEqual(listed);
  await expect(dialog.getByText(`Removes ${first}`)).toBeVisible();
  const mistake = { name: `Added to ${first} by mistake` };
  await expect(
    dialog
      .getByRole("checkbox", mistake)
      .or(dialog.getByRole("option", mistake)),
  ).toBeVisible();
  await shot(page, testInfo, "position-unticked");
  await click(dialog.getByRole("button", { name: "Done" }));
  await click(at);
  await page.keyboard.press("Escape");
  await expect(at).toHaveAccessibleName(/changed/);
  await expect(at).toHaveAccessibleDescription(
    new RegExp(`^Previous: ${first}`),
  );
  expect(await holds()).toBe(3);

  await click(saveButton(page));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect(await holds()).toBe(2);
});

test("Confirm a changed cell is only marked, says what it was, and Escape, Ctrl+Z, Undo row changes or Discard put it back without saving", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const from = await makeAccountType(`From${t}`);
  const to = await makeAccountType(`To${t}`);
  const officer = await officerWith(...ALL);
  const member = await makeMember({
    lastName: `Undo${t}`,
    typeId: from.id,
    phone: "+1 (619) 555-0134",
  });
  const name = full(`Undo${t}`);
  await signInAndOpen(page, officer, t);
  await startEditing(page);
  const status = await cell(page, name, "Status");
  const phone = await cell(page, name, "Phone");
  const back = async () => {
    await expect(status).toHaveAccessibleName(from.name);
    await expect(phone).toHaveAccessibleName("+1 (619) 555-0134");
    await expect(page.getByText(/unsaved change/)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Done", exact: true }),
    ).toBeVisible();
  };

  // Opening a status and leaving it changes nothing, and Delete never does.
  let list = await openChoice(page, name, "Status");
  await expect(option(list, "None")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Delete");
  await back();

  await chooseInCell(page, name, "Status", to.name);
  await expect(status).toHaveAccessibleName(
    new RegExp(`^${to.name},? changed$`),
  );
  await expect(status).toHaveAccessibleDescription(`Previous: ${from.name}`);
  list = await openChoice(page, name, "Status");
  await expect(
    list.getByRole("option", { name: `${from.name} Previous` }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await shot(page, testInfo, "changed-cell");
  // Escape on the changed cell puts the saved value back.
  await page.keyboard.press("Escape");
  await back();

  await click(phone);
  await page.keyboard.press("Delete");
  await expect(phone).toHaveAccessibleName(/^Empty,? changed$/);
  await expect(phone).toHaveAccessibleDescription(
    "Previous: +1 (619) 555-0134",
  );
  await page.keyboard.press("Control+z");
  await back();

  await chooseInCell(page, name, "Status", to.name);
  await typeIn(page, name, "Phone", "619-555-0177");
  await expect(page.getByText("2 unsaved changes").first()).toBeVisible();
  expect(await statusNow(member.id, THIS_TERM)).toBe(from.id);
  expect((await memberNow(member.id)).phone).toBe("+1 (619) 555-0134");
  await click(
    row(page, name).getByRole("button", { name: `More for ${name}` }),
  );
  await expect(page.getByRole("menuitem").first()).toHaveText(
    "Undo row changes",
  );
  await click(page.getByRole("menuitem", { name: "Undo row changes" }));
  await back();

  await chooseInCell(page, name, "Status", to.name);
  await click(page.getByRole("button", { name: "Discard" }));
  await expect(page.getByRole("button", { name: "Edit table" })).toBeVisible();
  await expect(status).toHaveAccessibleName(from.name);
  expect(await statusNow(member.id, THIS_TERM)).toBe(from.id);
  expect(await auditFor(member.id, officer.id)).toHaveLength(0);
});

test("Confirm the grid's keys move between cells, read only and editing, with one Tab stop, and only one pasted cell is taken", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const t = tag();
  const officer = await officerWith(...ALL);
  const a = await makeMember({ lastName: `Keya${t}` });
  await makeMember({ lastName: `Keyb${t}` });
  const [A, B] = [full(`Keya${t}`), full(`Keyb${t}`)];
  await signInAndOpen(page, officer, t);
  const press = (key: string) => page.keyboard.press(key);

  await expect(grid(page)).toHaveAccessibleDescription(
    "Arrow keys move between cells.",
  );
  await expect(grid(page)).toHaveAttribute("aria-rowcount", "3");
  await expect(grid(page)).toHaveAttribute("aria-colcount", "9");
  await expect(row(page, A)).toHaveAttribute("aria-rowindex", "2");
  await expect(grid(page).locator('[tabindex="0"]')).toHaveCount(1);
  await click(await cell(page, A, "Phone"));
  await expect(await cell(page, A, "Phone")).toBeFocused();
  await press("ArrowLeft");
  await expect(await cell(page, A, "Email")).toBeFocused();
  await press("ArrowDown");
  await expect(await cell(page, B, "Email")).toBeFocused();
  await press("ArrowUp");
  await press("ArrowUp");
  await expect(
    header(page, "Email").getByRole("button", { name: "Email" }),
  ).toBeFocused();
  await press("ArrowDown");
  await press("Home");
  await expect(row(page, A).getByRole("checkbox")).toBeFocused();
  await press("Space");
  await expect(row(page, A).getByRole("checkbox")).toBeChecked();
  await press("Space");
  await press("End");
  await expect(
    row(page, A).getByRole("button", { name: `More for ${A}` }),
  ).toBeFocused();
  await expect(grid(page).locator('[tabindex="0"]')).toHaveCount(1);
  await press("Tab");
  await expect(grid(page).locator(":focus")).toHaveCount(0);

  await startEditing(page);
  await expect(grid(page)).toHaveAccessibleDescription(
    "Arrow keys move between cells. Enter changes a cell. Escape goes to Done.",
  );
  await expect(await cell(page, A, "Status")).toBeFocused();
  for (const column of ["Position", "Email", "Phone"]) {
    await press("Tab");
    await expect(await cell(page, A, column), column).toBeFocused();
  }
  // PNM class and Last signed in can't change, so Tab passes them.
  await press("Tab");
  await expect(await cell(page, B, "Status")).toBeFocused();
  await press("Shift+Tab");
  await expect(await cell(page, A, "Phone")).toBeFocused();
  // Past the last cell that can change, and before the first, Tab leaves.
  // Four cells back: the arrows also visit PNM class, which only Tab passes.
  for (let i = 0; i < 4; i++) await press("ArrowLeft");
  await expect(await cell(page, A, "Status")).toBeFocused();
  await press("Shift+Tab");
  await expect(page.getByRole("button", { name: /^Columns/ })).toBeFocused();
  await click(await cell(page, B, "Phone"));
  await expect(await cell(page, B, "Phone")).toBeFocused();
  await press("Tab");
  await expect(
    page.getByRole("button", { name: "Done", exact: true }),
  ).toBeFocused();
  await click(await cell(page, A, "Phone"));
  await expect(await cell(page, A, "Phone")).toBeFocused();
  await press("Escape");
  await expect(
    page.getByRole("button", { name: "Done", exact: true }),
  ).toBeFocused();

  await click(await cell(page, A, "Status"));
  await expect(
    page.getByRole("listbox", { name: `Status for ${A}` }),
  ).toBeFocused();
  await press("Escape");
  await expect(await cell(page, A, "Status")).toBeFocused();

  // Typing starts a new value; Enter keeps it and moves down.
  await click(await cell(page, A, "Phone"));
  await page.keyboard.type("6195550122");
  await expect(textField(page, A, "Phone")).toHaveValue("+1 (619) 555-0122");
  await press("Enter");
  await expect(await cell(page, B, "Phone")).toBeFocused();
  await press("Enter");
  await expect(textField(page, B, "Phone")).toBeFocused();
  await page.keyboard.type("619");
  await press("Escape");
  await expect(await cell(page, B, "Phone")).toHaveAccessibleName("Empty");

  const email = await cell(page, A, "Email");
  await click(email);
  const paste = async (text: string) => {
    await page.evaluate((v) => navigator.clipboard.writeText(v), text);
    await press("Control+v");
  };
  await paste(`one@example.test\ttwo@example.test`);
  await expect(
    page.getByText("Paste one cell at a time.", { exact: true }),
  ).toBeVisible();
  await expect(email).toHaveAccessibleName(a.email);
  await paste(`  pasted-${t}@example.test \n`);
  await expect(email).toHaveAccessibleName(
    new RegExp(`^pasted-${t}@example\\.test,? changed$`),
  );
  await press("Control+z");
  await expect(email).toHaveAccessibleName(a.email);
  expect((await memberNow(a.id)).email).toBe(a.email);
});

test("Confirm the chapter's own choice, long text and date fields edit in their cells and are saved", async ({
  page,
}) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const shirt = await makeField("Shirt", {
    kind: "choice",
    options: ["Small", "Large"],
  });
  const story = await makeField("Story", { kind: "paragraph" });
  const joined = await makeField("Sworn", { kind: "date" });
  const officer = await officerWith("manage-the-roster");
  const member = await makeMember({ lastName: `Kind${t}` });
  await giveColumns(officer.id, [shirt.id, story.id, joined.id]);
  await signInAndOpen(page, officer, t);
  await startEditing(page);
  const name = full(`Kind${t}`);

  const list = await openChoice(page, name, shirt.name);
  await expect(list.getByRole("option").first()).toHaveText(/^None/);
  await click(option(list, "Large"));

  const long = await openText(page, name, story.name);
  await long.pressSequentially("First line");
  await long.press("Shift+Enter");
  await long.pressSequentially("Second line");
  await long.press("Enter");

  // From the keyboard all the way, with real keys: the date field takes what's
  // typed as month, day, year, and Enter keeps that day.
  await expect(await cell(page, name, story.name)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(await cell(page, name, joined.name)).toBeFocused();
  await page.keyboard.press("Enter");
  const date = page.getByLabel(`${joined.name} for ${name}`, { exact: true });
  await expect(date).toBeFocused();
  await page.keyboard.type("03052027");
  await expect(date).toHaveValue("2027-03-05");
  await page.keyboard.press("Enter");
  await expect(date).toHaveCount(0);

  await click(saveButton(page));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const answers = await query<{ field_id: string; value: string }>(
    "select field_id, value from profile_answers where member_id = $1",
    [member.id],
  );
  const answered = Object.fromEntries(
    answers.map((r) => [r.field_id, r.value]),
  );
  expect(answered).toEqual({
    [shirt.id]: "Large",
    [story.id]: "First line\nSecond line",
    [joined.id]: "2027-03-05",
  });
});

test("Confirm a locked cell says why when it's selected", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const officer = await officerWith(
    "manage-the-roster",
    "edit-member-details",
    "force-a-password-reset",
  );
  // The table is narrowed to this test's tag, which the officer's own row
  // needs in its name too.
  officer.lastName = `Self${t}`;
  await query("update members set last_name = $2 where id = $1", [
    officer.id,
    officer.lastName,
  ]);
  const joined = await makeMember({ lastName: `Joined${t}`, signIn: true });
  const waiting = await makeMember({ lastName: `Waiting${t}` });
  await whileChangingPermissions([joined.id, waiting.id], async () => {
    await signInAndOpen(page, officer, t);
    await startEditing(page);
    for (const [who, why] of [
      [officer.lastName, "Edit in Settings."],
      [joined.lastName, "Only the member can edit this."],
      [waiting.lastName, "Only an admin can edit this."],
    ] as const) {
      const at = await cell(page, full(who), "Email");
      await click(at);
      await expect(at, why).toHaveAttribute("aria-readonly", "true");
      await expect(at, why).toHaveAccessibleDescription(why);
      await expect(page.getByText(why, { exact: true }).first()).toBeVisible();
      await expect(textField(page, full(who), "Email"), why).toHaveCount(0);
    }
    await shot(page, testInfo, "locked-reason");
  });
});

// --- Birthdays --------------------------------------------------------------

const birthdayNow = async (id: string) =>
  (
    await query(
      "select birthday_month as month, birthday_day as day from members where id = $1",
      [id],
    )
  )[0]!;

const BOTH = "Choose both the month and the day.";

test("Confirm choosing only a birthday's day in the table never fills in a month, asks for both, and February 30 is refused", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  const member = await makeMember({ lastName: `Born${t}` });
  await giveColumns(officer.id, ["birthday"]);
  await signInAndOpen(page, officer, t);
  await startEditing(page);
  const name = full(`Born${t}`);
  const popover = cellDialog(page, name, "Birthday");
  const month = popover.getByRole("combobox", { name: "Month" });
  const day = popover.getByRole("combobox", { name: "Day" });
  const done = popover.getByRole("button", { name: "Done" });
  const open = async () => {
    if (!(await popover.isVisible())) {
      await click(await cell(page, name, "Birthday"));
    }
    await expect(popover).toBeVisible();
  };

  await open();
  await day.selectOption({ label: "14" });
  await expect(month).toHaveValue("");
  await click(done);
  await expect(page.getByText(BOTH).first()).toBeVisible();
  await shot(page, testInfo, "birthday-day-only");
  if (!(await popover.isVisible())) await click(saveButton(page));
  expect(await birthdayNow(member.id)).toEqual({ month: null, day: null });

  await open();
  await month.selectOption({ label: "February" });
  await day.selectOption({ label: "30" });
  await click(done);
  await expect(
    page
      .getByText("That month doesn't have that day. Choose another day.")
      .first(),
  ).toBeVisible();

  await open();
  await month.selectOption({ label: "March" });
  await day.selectOption({ label: "14" });
  await click(done);
  await click(saveButton(page));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect(await birthdayNow(member.id)).toEqual({ month: 3, day: 14 });
});

test("Confirm on a member's edit page choosing only a birthday's day never fills in January, and nothing is saved until both are chosen", async ({
  page,
}) => {
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  const member = await makeMember({ lastName: `Born${t}` });
  await signIn(page.context(), officer.email);
  await page.goto(`${TABLE}/${member.id}`);
  const month = page.getByRole("combobox", { name: /(^|: )month$/i });
  const day = page.getByRole("combobox", { name: /(^|: )day$/i });
  await day.selectOption({ label: "14" });
  await expect(month).toHaveValue("");
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(page.getByText(BOTH).first()).toBeVisible();
  expect(await birthdayNow(member.id)).toEqual({ month: null, day: null });
});

// --- Family, Bigs and Littles -----------------------------------------------

const linksOf = (littleId: string) =>
  query("select big_id, official from family_links where little_id = $1", [
    littleId,
  ]);

async function showColumns(page: Page, columns: string[]) {
  const panel = await openPanel(page, "Columns");
  for (const column of columns) {
    await click(panel.getByRole("checkbox", { name: column, exact: true }));
  }
  await closePanel(page);
}

test("Confirm the Family, Bigs and Littles columns show each member's family, bigs and littles, marking an unofficial big, and Family filters", async ({
  page,
}, testInfo) => {
  const t = tag();
  const w = await world();
  const family = await w.family(`Oak${t}`);
  const big = await w.person("Bea");
  const extra = await w.person("Uma");
  const little = await w.person("Lil");
  await lineIn(big, family);
  await bigOf(big, little);
  await bigOf(extra, little, false);
  const officer = await officerWith("manage-the-roster");
  await signInAndOpen(page, officer, w.t);
  await showColumns(page, ["Family", "Bigs", "Littles"]);

  await expect(await cell(page, little.name, "Family")).toHaveAccessibleName(
    new RegExp(family.name),
  );
  const bigs = await cell(page, little.name, "Bigs");
  await expect(bigs).toHaveAccessibleName(new RegExp(big.name));
  await expect(bigs).toHaveAccessibleName(
    new RegExp(`${extra.name} \\(unofficial\\)`),
  );
  await expect(await cell(page, big.name, "Littles")).toHaveAccessibleName(
    little.name,
  );
  await expect(await cell(page, big.name, "Bigs")).toHaveAccessibleName(
    "Empty",
  );
  await shot(page, testInfo, "family-columns");

  const panel = await openPanel(page, "Filter");
  await click(panel.getByRole("button", { name: "Add a filter" }));
  await pick(panel.getByRole("combobox", { name: "Column" }), "Family");
  await pick(panel.getByRole("combobox", { name: "Condition" }), "is");
  await pick(panel.getByRole("combobox", { name: "Value" }), family.name);
  await closePanel(page);
  await expect(row(page, little.name)).toBeVisible();
  await expect(row(page, extra.name)).toHaveCount(0);
});

test("Confirm an officer with Edit the family tree changes bigs and littles in the table, saved with Save changes, and a big the tree refuses says why", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const w = await world();
  const big = await w.person("Bea");
  const little = await w.person("Lil");
  const officer = await officerWith(
    "manage-the-roster",
    "edit-the-family-tree",
  );
  await giveColumns(officer.id, ["family", "bigs", "littles"]);
  await signInAndOpen(page, officer, w.t);
  await startEditing(page);
  await expect(await cell(page, little.name, "Family")).toHaveAttribute(
    "aria-readonly",
    "true",
  );

  const add = async (
    who: string,
    column: "Bigs" | "Littles",
    other: string,
  ) => {
    await click(await cell(page, who, column));
    const dialog = cellDialog(page, who, column);
    await dialog.getByRole("combobox").fill(other);
    await expect(dialog.getByRole("option", { name: other })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(
      dialog.getByRole("option", { name: other, selected: true }),
    ).toBeVisible();
    return dialog;
  };
  const dialog = await add(little.name, "Bigs", big.name);
  const unofficial = { name: `${big.name} is an unofficial big` };
  await click(
    dialog
      .getByRole("checkbox", unofficial)
      .or(dialog.getByRole("option", unofficial)),
  );
  await click(dialog.getByRole("button", { name: "Done" }));
  expect(await linksOf(little.id)).toEqual([]);
  await click(saveButton(page));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect(await linksOf(little.id)).toEqual([
    { big_id: big.id, official: false },
  ]);

  // The little can't also be their big's big.
  await startEditing(page);
  const loop = await add(big.name, "Bigs", little.name);
  await click(loop.getByRole("button", { name: "Done" }));
  await click(saveButton(page));
  const refused = await cell(page, big.name, "Bigs");
  await expect(refused).toHaveAttribute("aria-invalid", "true");
  await expect(refused).toHaveAccessibleDescription(/is already below/);
  await shot(page, testInfo, "big-refused");
  expect(await linksOf(big.id)).toEqual([]);
});

test("Confirm Bigs and Littles are read only without Edit the family tree, and a change sent after it's taken away is refused", async ({
  page,
}) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const w = await world();
  const big = await w.person("Bea");
  const little = await w.person("Lil");
  const officer = await officerWith(
    "manage-the-roster",
    "edit-the-family-tree",
  );
  await giveColumns(officer.id, ["bigs", "littles", "phone"]);
  await signInAndOpen(page, officer, w.t);
  await startEditing(page);
  await click(await cell(page, big.name, "Littles"));
  const dialog = cellDialog(page, big.name, "Littles");
  await dialog.getByRole("combobox").fill(little.name);
  await click(dialog.getByRole("option", { name: little.name }));
  await click(dialog.getByRole("button", { name: "Done" }));
  await revoke(officer.id, "edit-the-family-tree");
  await click(saveButton(page));
  await expect(page.getByText("Nothing was saved.")).toBeVisible();
  expect(await linksOf(little.id)).toEqual([]);

  await openTable(page, w.t);
  await startEditing(page);
  for (const column of ["Bigs", "Littles"]) {
    const at = await cell(page, big.name, column);
    await expect(at, column).toHaveAttribute("aria-readonly", "true");
    await expect(at, column).toHaveAccessibleDescription(
      "No permission to edit.",
    );
  }
});

// --- Members with no email --------------------------------------------------

test("Confirm a member with no email reads No email once in their row, nothing above the table repeats it, and the No email filter finds them for officers who can add one", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  const statusOnly = await officerWith("change-a-members-status");
  await makeMember({ lastName: `Has${t}` });
  await makeMember({ lastName: `None${t}`, email: null });
  const [H, N] = [full(`Has${t}`), full(`None${t}`)];
  await signInAndOpen(page, officer, t);
  await expect(await cell(page, N, "Email")).toHaveText("No email");
  const last = await cell(page, N, "Last signed in");
  await expect(last).toHaveText("—");
  await expect(last).toHaveAccessibleName("Empty");

  // Nothing above the table repeats it, with the filter off or on.
  const nothingAbove = async () => {
    await expect(page.getByText(/no email and can't sign in/)).toHaveCount(0);
    await expect(control(page, "Show members with no email")).toHaveCount(0);
    await expect(
      page.getByText("Adding an email sends their invitation."),
    ).toHaveCount(0);
  };
  await nothingAbove();
  await shot(page, testInfo, "no-email-row");

  const panel = await openPanel(page, "Filter");
  await click(panel.getByRole("checkbox", { name: "No email" }));
  await closePanel(page);
  await expect(
    page.getByRole("button", { name: "No email, remove" }),
  ).toBeVisible();
  await expect(row(page, N)).toBeVisible();
  await expect(row(page, H)).toHaveCount(0);
  await nothingAbove();

  await click(page.getByRole("button", { name: "No email, remove" }));
  await expect(row(page, H)).toBeVisible();

  await context.clearCookies();
  await signInAndOpen(page, statusOnly, t);
  await expect(row(page, N)).toBeVisible();
  await nothingAbove();
  const theirs = await openPanel(page, "Filter");
  await expect(theirs.getByRole("checkbox", { name: "No email" })).toHaveCount(
    0,
  );
});

// --- The count and the search row -------------------------------------------

test("Confirm the box above the table says how many members only while a search or filter is on, and on phones its header row is gone otherwise", async ({
  page,
}, testInfo) => {
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  await makeMember({ lastName: `One${t}` });
  await makeMember({ lastName: `Two${t}`, email: null });
  await signInAndOpen(page, officer);
  const count = main(page).getByRole("heading", { name: /^\d+ members?$/ });
  // How far down the box the table starts: nothing but the border when the
  // box has no header row.
  const above = async () => {
    const box = main(page).getByRole("region", {
      name: "Members",
      exact: true,
    });
    return (await grid(page).boundingBox())!.y - (await box.boundingBox())!.y;
  };
  const uncounted = async () => {
    await expect(count).toHaveCount(0);
    if (isPhone(page)) await expect.poll(above).toBeLessThanOrEqual(2);
  };
  await uncounted();
  await shot(page, testInfo, "members-uncounted");

  await searchField(page).fill(t);
  await expect(count).toHaveText("2 members");
  await searchField(page).fill(full(`One${t}`));
  await expect(count).toHaveText("1 member");
  await shot(page, testInfo, "members-counted");
  await searchField(page).fill("");
  await uncounted();

  // A filter with no search counts too.
  const panel = await openPanel(page, "Filter");
  await click(panel.getByRole("checkbox", { name: "No email" }));
  await closePanel(page);
  await expect(count).toBeVisible();
  await click(page.getByRole("button", { name: "No email, remove" }));
  await uncounted();
});

test("Confirm the search field stops at 640px on a wide window, with Filter and Columns right after it in the same row", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own width");
  await page.setViewportSize({ width: 1920, height: 1080 });
  const officer = await officerWith("manage-the-roster");
  await signInAndOpen(page, officer);

  const field = (await searchField(page).boundingBox())!;
  expect(field.width, "the field's width").toBeLessThanOrEqual(640.5);
  // It still takes the room it's allowed.
  expect(field.width, "the field's width").toBeGreaterThan(600);

  let end = field.x + field.width;
  for (const name of ["Filter", "Columns"]) {
    const button = (await main(page)
      .getByRole("button", { name: new RegExp(`^${name}`) })
      .boundingBox())!;
    expect(
      Math.abs(button.y + button.height / 2 - (field.y + field.height / 2)),
      `${name} is in the field's row`,
    ).toBeLessThanOrEqual(2);
    expect(button.x - end, `the space before ${name}`).toBeGreaterThanOrEqual(
      0,
    );
    expect(button.x - end, `the space before ${name}`).toBeLessThanOrEqual(16);
    end = button.x + button.width;
  }
  await shot(page, testInfo, "members-search-row");
});

// --- The dates from APOonline -----------------------------------------------

const fieldId = async (key: string) =>
  String(
    (await query("select id from profile_fields where key = $1", [key]))[0]!.id,
  );

/** A member imported from APOonline, who has never signed in to the app. */
async function imported(t: string) {
  const member = await makeMember({ lastName: `Apo${t}` });
  const lastThere = await fieldId("last-signed-in-apoonline");
  await query(
    "insert into profile_answers (member_id, field_id, value) values ($1, $2, '2019-08-27'), ($1, $3, '2011-11-30')",
    [member.id, await fieldId("registered-on-apoonline"), lastThere],
  );
  return { member, name: full(`Apo${t}`), lastThere };
}

test("Confirm the day a member last signed in to APOonline is offered in no column, filter or download, never fills Last signed in, and Registered keeps its date under that name", async ({
  page,
}, testInfo) => {
  const t = tag();
  const officer = await officerWith(
    "manage-the-roster",
    "download-csvs",
    "view-reports",
  );
  const { name } = await imported(t);
  await signInAndOpen(page, officer, t);
  await expect(await cell(page, name, "Last signed in")).toHaveAccessibleName(
    "Empty",
  );

  const columns = await openPanel(page, "Columns");
  await expect(
    columns.getByRole("checkbox", { name: "Registered", exact: true }),
  ).toBeVisible();
  await expect(
    columns.getByRole("checkbox", { name: /APOonline/ }),
  ).toHaveCount(0);
  await shot(page, testInfo, "columns-without-apoonline");
  await click(
    columns.getByRole("checkbox", { name: "Registered", exact: true }),
  );
  await closePanel(page);

  const filter = await openPanel(page, "Filter");
  await pick(filter.getByRole("combobox", { name: "Last signed in" }), "Never");
  await click(filter.getByRole("button", { name: "Add a filter" }));
  const offered = await optionsOf(
    filter.getByRole("combobox", { name: "Column" }),
  );
  expect(offered).toContain("Registered");
  expect(offered.join("|")).not.toMatch(/APOonline/);
  await page.keyboard.press("Escape");
  await closePanel(page);
  await expect(row(page, name)).toBeVisible();

  if (!isPhone(page)) {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      click(control(main(page), "Download CSV")),
    ]);
    const csv = await readFile(await download.path(), "utf8");
    expect(csv).toContain("Registered");
    expect(csv).not.toMatch(/APOonline|\b2011\b/);
  }

  await page.goto("/reports/member-details");
  await expect(
    main(page).getByRole("heading", { level: 1 }).first(),
  ).toBeVisible();
  await expect(main(page)).toContainText("Registered");
  await expect(main(page)).not.toContainText("APOonline");
});

test("Confirm an officer who had the APOonline sign-in column just loses it, keeping the other columns' order and widths", async ({
  page,
}) => {
  test.skip(isPhone(page), RESIZE_ONLY);
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  const { lastThere } = await imported(t);
  await giveColumns(officer.id, ["email", "status"]);
  await signInAndOpen(page, officer, t);
  // So few columns share the box's spare room, so they're measured, not
  // assumed to be at their starting widths.
  const email = (await settledBox(header(page, "Email"))).width;
  const status = (await settledBox(header(page, "Status"))).width;
  const saved = nextSave(page);
  // Email's edge is inside the table's box. The last column's is at its right,
  // where dragging on also scrolls the table and widens the column further.
  await dragEdge(page, "Email", 60);
  await near(header(page, "Email"), email + 60);
  await saved;
  await giveColumns(officer.id, ["email", lastThere, "status"]);
  await openTable(page, t);
  const known = ["Name", "Email", "Status"];
  expect(
    (await headers(page)).filter((h) => known.includes(h) || /APO/.test(h)),
  ).toEqual(known);
  await near(header(page, "Email"), email + 60);
  await near(header(page, "Status"), status);
});

test("Confirm a saved filter on the APOonline sign-in date matches nobody and says Removed field until that row is taken off", async ({
  page,
}, testInfo) => {
  const t = tag();
  const officer = await officerWith("manage-the-roster");
  const { name, lastThere } = await imported(t);
  const saved = `Old ${t}`;
  await query(
    "insert into saved_filters (member_id, name, filter) values ($1, $2, $3)",
    [
      officer.id,
      saved,
      JSON.stringify({
        status: [],
        position: [],
        pnmClass: [],
        signedIn: "",
        bounces: false,
        twoStepOff: false,
        rows: [{ column: lastThere, condition: "after", value: "2000-01-01" }],
      }),
    ],
  );
  await signInAndOpen(page, officer, t);
  await expect(row(page, name)).toBeVisible();
  let panel = await openPanel(page, "Filter");
  await pick(panel.getByRole("combobox", { name: "Saved filters" }), saved);
  await expect(panel).toContainText("Removed field");
  await closePanel(page);
  await expect(row(page, name)).toHaveCount(0);
  await expect(page.getByText("No members found.")).toBeVisible();
  const chip = page.getByRole("button", { name: /Removed field.*, remove$/ });
  await expect(chip).toBeVisible();
  await shot(page, testInfo, "removed-field-filter");

  await click(chip);
  await expect(row(page, name)).toBeVisible();
  panel = await openPanel(page, "Filter");
  await expect(panel).not.toContainText("Removed field");
});

test("Confirm the officer table on a phone is drawn without a computer's Download CSV and Edit table before the page's scripts run, and its first member stays where they were drawn", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), "A computer shows both buttons.");
  const officer = await officerWith("manage-the-roster");
  await signIn(context, officer.email);

  const { tab, runScripts } = await openWithoutScripts(context, TABLE);
  const list = main(tab).getByRole("region", { name: "Members", exact: true });
  const first = list.getByRole("link").filter({ visible: true }).first();
  const expectNoTableBar = async () => {
    await expect(first).toBeVisible();
    for (const name of [/Download CSV/, "Edit table"])
      await expect(list.getByRole("button", { name })).toHaveCount(0);
  };

  await expectNoTableBar();
  const drawnAt = await topOf(first);

  runScripts();
  const panel = tab.getByRole("dialog");
  await answers(main(tab).getByRole("button", { name: /^Filter/ }), panel);
  await closeAgain(tab, panel);

  await expectNoTableBar();
  expect(Math.abs((await topOf(first)) - drawnAt)).toBeLessThanOrEqual(1);
});

test("Confirm the officer table on a phone without JavaScript shows how many members there are and no Show more button that does nothing", async ({
  browser,
  page,
}) => {
  test.skip(!isPhone(page), "A computer has pages under its table.");
  // More than one page of members.
  await makeMany(`Nojs${tag()}`, 60, seedAccountTypes.active.id);
  const officer = await officerWith("manage-the-roster");
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    await signIn(context, officer.email);
    const phone = await context.newPage();
    await phone.goto(TABLE);
    // Without scripts the content isn't moved inside the page's main part.
    const list = phone.getByRole("region", {
      name: "Members",
      exact: true,
    });
    await expect(
      list.getByRole("link").filter({ visible: true }).first(),
    ).toBeVisible();
    await expect(phone.getByRole("button", { name: /^Show more/ })).toHaveCount(
      0,
    );
    await expect(
      phone
        .getByText(/\bof [\d,]+\b/)
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});
