import type { Locator } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { seedAccountTypes, seedGroups } from "../../server/db/seed.ts";
import { positions } from "../../server/db/schema.ts";
import { sessionCookies, signIn } from "../support/auth";
import { test, expect, checkAccessibility } from "../support/test";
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

// The officer table: the Members tab of Membership, where officers change
// member records one at a time or many at once. What the menu's Membership
// entry points at with each switch on or off is in officer-table.test.ts; the
// switched-off server is in roster.switches-off.spec.ts.
//
// SHARED STATE: every spec runs in parallel against one seeded database, so
// each test makes its own officer and people and searches for them.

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
  await expect(main(page).getByRole("table").getByRole("textbox")).toHaveCount(
    0,
  );
  await expect(main(page).getByRole("table").getByRole("combobox")).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: "Edit table" })).toHaveCount(
    isPhone(page) ? 0 : 1,
  );
  await shot(page, testInfo, "officer-table");

  // Clear search goes away once pressed, so focus goes to the emptied field.
  await searchField(page).fill(`Nobody${t}`);
  await expect(page.getByText(`No members match “Nobody${t}”.`)).toBeVisible();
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
  await expect(main(page).getByRole("table")).toHaveCount(0);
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
  await expect(page.getByText("No members match these filters.")).toBeVisible();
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
  await expect(
    page.getByText(
      "HQ emails Jordan again. If one bounces, the mark comes back.",
    ),
  ).toBeVisible();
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
  await expect(page.getByText("No members match")).toBeVisible();
  await expect(row(page, name)).toHaveCount(0);

  const bounceAgain = () =>
    query(
      "update members set email_bounced_at = '2026-03-13T20:00:00Z' where id = $1",
      [member.id],
    );
  const working = page.getByText(
    "HQ emails Jordan again. If one bounces, the mark comes back.",
  );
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
  await expect(
    page.getByText(
      "HQ emails Jordan again. If one bounces, the mark comes back.",
    ),
  ).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(more).toBeFocused();

  // On their own profile it's the menu's only item, so the menu goes with it.
  await page.goto(`/members/${officer.id}`);
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem")).toHaveCount(1);
  await expect(item).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByText("HQ emails Pat again. If one bounces, the mark comes back."),
  ).toBeVisible();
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
  await expect(main(page).getByRole("table").getByRole("checkbox")).toHaveCount(
    0,
  );
  for (const readOnly of ["Name", "PNM class", "Last signed in"]) {
    const c = await cell(page, full(`Sta${t}`), readOnly);
    await expect(c.getByRole("textbox")).toHaveCount(0);
    await expect(c.getByRole("combobox")).toHaveCount(0);
  }

  await pick(
    (await cell(page, full(`Sta${t}`), "Status")).getByRole("combobox"),
    to.name,
  );
  await (
    await cell(page, full(`Pho${t}`), "Phone")
  )
    .getByRole("textbox")
    .fill("619-555-0177");
  const email = `changed-${t}@example.test`;
  await (
    await cell(page, full(`Ema${t}`), "Email")
  )
    .getByRole("textbox")
    .fill(email);
  await pick(
    (await cell(page, full(`Hol${t}`), "Position")).getByRole("combobox"),
    `Chair ${t}`,
  );
  await page.keyboard.press("Escape");
  await (
    await cell(page, full(`Maj${t}`), major.name)
  )
    .getByRole("textbox")
    .fill("Biology");
  await page.keyboard.press("Tab");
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
  const field = async () =>
    (await cell(page, full(`Bad${t}`), "Email")).getByRole("textbox");
  await (await field()).fill("not-an-email");
  await (
    await cell(page, full(`Good${t}`), "Phone")
  )
    .getByRole("textbox")
    .fill("619-555-0188");
  await click(saveButton(page));

  await expect(
    page.getByText("1 row wasn't saved. Everything else was."),
  ).toBeVisible();
  await expect(
    page.getByText(/enter an email address, like name@example\.com/i).first(),
  ).toBeVisible();
  await expect(await field()).toHaveValue("not-an-email");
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
  const field = (await cell(page, full(`Long${t}`), "Email")).getByRole(
    "textbox",
  );
  const email = `${"a".repeat(250)}@example.test`;
  await field.fill(email);
  await (
    await cell(page, full(`Good${t}`), "Phone")
  )
    .getByRole("textbox")
    .fill("619-555-0199");
  await click(saveButton(page));

  await expect(
    page.getByText("1 row wasn't saved. Everything else was."),
  ).toBeVisible();
  await expect(
    page.getByText(/enter an email address, like name@example\.com/i).first(),
  ).toBeVisible();
  await expect(field).toHaveValue(email);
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
  const field = (await cell(page, full(`Only${t}`), "Email")).getByRole(
    "textbox",
  );
  await field.fill("not-an-email");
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
  await expect(field).toHaveValue("not-an-email");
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
    await (
      await cell(page, name, "Phone")
    )
      .getByRole("textbox")
      .fill("619-555-0199");
    await page.keyboard.press("Tab");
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
  await click(dialog.getByRole("button", { name: "Stay" }));
  await expect(
    (await cell(page, name, "Phone")).getByRole("textbox"),
  ).toHaveValue("+1 (619) 555-0199");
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
  await (
    await cell(page, invited.name, "Email")
  )
    .getByRole("textbox")
    .fill(email);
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
  await expect(
    (await cell(page, name, "Phone")).getByRole("textbox"),
  ).toBeVisible();
  for (const column of ["Status", "Email", "Position"]) {
    const c = await cell(page, name, column);
    await expect(c.getByRole("textbox"), column).toHaveCount(0);
    await expect(c.getByRole("combobox"), column).toHaveCount(0);
    await expect(c.getByRole("button"), column).toHaveCount(0);
  }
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
  await pick(
    (await cell(page, full(`Sta${t}`), "Status")).getByRole("combobox"),
    to.name,
  );
  await (
    await cell(page, full(`Ema${t}`), "Email")
  )
    .getByRole("textbox")
    .fill(`refused-${t}@example.test`);
  await pick(
    (await cell(page, full(`Hol${t}`), "Position")).getByRole("combobox"),
    `Chair ${t}`,
  );
  await page.keyboard.press("Escape");
  await (
    await cell(page, full(`Pho${t}`), "Phone")
  )
    .getByRole("textbox")
    .fill("619-555-0166");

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
    await expect(
      (await cell(page, who, "Email")).getByRole("textbox"),
    ).toHaveCount(0);
    status = (await cell(page, who, "Status")).getByRole("combobox");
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
  await pick(status, types[2]!.name);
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
    await expect(
      (await cell(page, name, "Status")).getByRole("combobox"),
    ).toBeVisible();
    await expect(
      main(page).getByRole("table").getByRole("combobox"),
    ).toHaveCount(1);
    await expect(
      main(page).getByRole("table").getByRole("textbox"),
    ).toHaveCount(0);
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
  await expect(dialog.getByText(/1 already has it\./)).toBeVisible();
  await shot(page, testInfo, "edit-many");
  await click(dialog.getByRole("button", { name: "Edit 4 members" }));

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
});

test("Confirm choosing All in Rows per page shows the whole filtered list on one page, and the choice is remembered", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), DESKTOP_ONLY);
  const t = tag();
  const type = await makeAccountType(`Type${t}`);
  const officer = await officerWith("manage-the-roster");
  await makeMany(`Page${t}`, 60, type.id);
  await signInAndOpen(page, officer, t);
  const rows = main(page)
    .getByRole("row")
    .filter({ hasText: `Page${t}` });
  await expect(rows).toHaveCount(50);
  await pick(page.getByRole("combobox", { name: "Rows per page" }), "All");
  await expect(rows).toHaveCount(60);
  await expect(page.getByText("1–60 of 60")).toBeVisible();
  await expect(page.getByRole("button", { name: "Next" })).toBeDisabled();
  await shot(page, testInfo, "all-rows");
  await openTable(page, t);
  await expect(rows).toHaveCount(60);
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
    const inBox = await main(page)
      .getByRole("table")
      .evaluate((table) => {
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
  await pick(
    (await cell(page, full(`Cla${t}`), "Position")).getByRole("combobox"),
    `Picked ${t}`,
  );
  await page.keyboard.press("Escape");
  await (
    await cell(page, full(`Oth${t}`), "Phone")
  )
    .getByRole("textbox")
    .fill("619-555-0199");

  // Another officer gives them a position while the table is open.
  await query(
    "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
    [theirs!.id, clashed.id, THIS_TERM],
  );
  await click(saveButton(page));

  await expect(
    page.getByText("1 row wasn't saved. Everything else was."),
  ).toBeVisible();
  const said = `${full(`Cla${t}`)}'s positions changed since you opened the table. Pat now holds Given ${t}.`;
  await expect(row(page, full(`Cla${t}`)).getByText(said)).toBeVisible();
  await expect(
    main(page).getByRole("link", {
      name: said,
      exact: true,
    }),
  ).toBeVisible();
  // A message that starts with a person's name keeps its capital letter.
  await expect(
    main(page).getByRole("link", {
      name: `${said.charAt(0).toLowerCase()}${said.slice(1)}`,
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    row(page, full(`Cla${t}`)).locator('[aria-invalid="true"]'),
  ).not.toHaveCount(0);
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
  await expect(
    (await cell(page, full(`Cla${t}`), "Position")).getByRole("button", {
      name: `Remove Picked ${t}`,
    }),
  ).toBeVisible();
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
    refusal: `${full(`Two${t}`)}'s positions changed since you opened the table. Pat now holds Given ${t}.`,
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
  const email = async () =>
    (await cell(page, w.name, "Email")).getByRole("textbox");
  await pick((await position()).getByRole("combobox"), w.picked);
  await page.keyboard.press("Escape");
  await (await email()).fill(w.taken);

  await w.giveMeanwhile();
  await click(saveButton(page));
  await expect(await email()).toHaveAttribute("aria-invalid", "true");
  expect(await w.held()).toEqual([w.theirs]);

  await (await email()).fill(w.free);
  await click(saveButton(page));
  await expect(row(page, w.name).getByText(w.refusal)).toBeVisible();
  await shot(page, testInfo, "row-refused-again");
  expect(await w.held()).toEqual([w.theirs]);
  await expect(
    (await position()).getByRole("button", { name: `Remove ${w.picked}` }),
  ).toBeVisible();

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
  await expect(
    page.getByText("positions changed since you opened the table"),
  ).toHaveCount(0);
  await shot(page, testInfo, "saved-again-after-going-back");
  expect(await held()).toEqual([second!.id]);
});
