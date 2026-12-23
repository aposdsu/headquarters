import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { bigOf, lineIn, world as familyWorld } from "./family-tree-helpers";
import {
  main,
  officerWith,
  openPanel,
  openTable,
  order,
  pick,
  query,
  row,
  signInAndOpen,
} from "./officer-table-helpers";
import { cleanUpFields, makeField } from "./profile-fields-helpers";
import {
  applyFilter,
  chooseIn,
  chooseMany,
  ensureOpen,
  expectPanelPlacement,
  filterButton,
  hold,
  makePosition,
  offered,
  openFilter,
  option,
  searchIn,
  sinceSpring,
} from "./member-filters-helpers";
import {
  makeAccountType,
  makeMany,
  makeMember,
  memberEntry,
  openTab,
  tag,
} from "./roster-helpers";
import { click, control, needsDatabase, shot } from "./shell-helpers";

// The filters on the officer table and on the Members page. The panel's
// choices apply as they change (a phone's sheet applies them when it's closed).
// The saved filters' server side (the actions, filterMembers and the switch) is
// in member-filters.test.ts, the migration in member-filters-migration.test.ts,
// and the switched-off server in member-filters.switches-off.spec.ts.
//
// What the screens must offer, besides what the existing officer table specs
// already rely on:
// - the officer table's Filter panel holds a "Saved filters" select only when
//   the officer has saved filters, and choosing one sets the filters below it;
// - "Save this filter" opens a dialog with a "Name" field and a "Save filter"
//   button; saving under a name the officer already has, whatever its case,
//   replaces that filter instead of adding a second one;
// - a filter chip is a button named "Remove filter: <filter> <value>" (or, as
//   the table has named them so far, "<filter> <value>, remove");
// - the bulk bar of selected rows has no Copy emails and no Copy phones.
//
// SHARED STATE: every spec runs in parallel against one seeded database, so
// each test makes its own officer, members and positions and narrows the list
// to them.

needsDatabase();
test.afterEach(cleanUpFields);

const full = (lastName: string) => `Pat ${lastName}`;
// A chip is named for what it removes. Both namings the screens have used are
// accepted: "Remove filter: PNM class Spring 2027" and "PNM class Spring 2027, remove".
const chip = (page: Page, name: string) =>
  page.getByRole("button", {
    name: new RegExp(`^(Remove filter: ${name}|${name} .*, remove$)`),
  });
const anyChip = (page: Page) =>
  page.getByRole("button", { name: /^Remove filter: |, remove$/ });

test("Confirm the officer table's Status, Position and PNM class filters are comboboxes with search that choose several, the filters narrow the list together, and each filter's chip removes it", async ({
  page,
}, testInfo) => {
  const t = tag();
  const [t1, t2, t3] = await Promise.all(
    ["One", "Two", "Three"].map((n) => makeAccountType(`${n}${t}`)),
  );
  const chair = await makePosition(`Chair ${t}`);
  const vice = await makePosition(`Vice ${t}`);
  const officer = await officerWith("manage-the-roster");
  const [a, b, c] = await Promise.all(
    ["A", "B", "C", "D", "E"].map((n, i) =>
      makeMember({
        lastName: `${n}${t}`,
        typeId: [t1, t2, t3, t1, undefined][i]?.id,
      }),
    ),
  );
  await hold(chair, a!.id);
  await hold(vice, b!.id);
  await hold(chair, c!.id);
  // B's class is Spring 2026, the first term they have a status in.
  await sinceSpring(b!.id, t2!.id);
  const [A, B, C, D, E] = ["A", "B", "C", "D", "E"].map((n) =>
    full(`${n}${t}`),
  );
  await signInAndOpen(page, officer, t);
  const listed = async () => (await order(page, [A!, B!, C!, D!, E!])).sort();
  await expect.poll(listed).toEqual([A, B, C, D, E].sort());

  const panel = await openFilter(page);
  for (const label of ["Status", "Position", "PNM class"]) {
    const field = panel.getByRole("combobox", {
      name: new RegExp(`^${label}`),
    });
    expect(
      await field.evaluate((el) => el.tagName),
      `${label} is a combobox with search, not a select`,
    ).not.toBe("SELECT");
  }
  await expect(
    panel.getByRole("combobox", { name: /^Last signed in/ }),
  ).toBeVisible();
  await expect(
    panel.getByRole("checkbox", { name: "Email bounces" }),
  ).toBeVisible();
  await expect(
    panel.getByRole("checkbox", { name: "Two-step sign-in off" }),
  ).toBeVisible();
  // Progress, money and missing fields are reports, not filters of this table.
  await expect(
    panel.getByText(/progress|behind|missing|owes|dues/i),
  ).toHaveCount(0);

  // Typing narrows the list of classes.
  await searchIn(
    page,
    panel.getByRole("combobox", { name: /^PNM class/ }),
    "Spring",
  );
  await expect(option(page, "Spring 2026")).toBeVisible();
  await expect(option(page, "Fall 2026")).toHaveCount(0);
  await click(option(page, "Spring 2026"));
  await applyFilter(page);
  await expect.poll(listed).toEqual([B]);

  // Two classes at once show the members of either, and not E, who has none.
  await chooseMany(page, "PNM class", ["Fall 2026"]);
  await applyFilter(page);
  await expect.poll(listed).toEqual([A, B, C, D].sort());
  await expect(chip(page, "PNM class").first()).toBeVisible();

  await chooseMany(page, "Status", [t1!.name, t2!.name]);
  await applyFilter(page);
  await expect.poll(listed).toEqual([A, B, D].sort());

  await chooseMany(page, "Position", [`Chair ${t}`, `Vice ${t}`]);
  await applyFilter(page);
  await expect.poll(listed).toEqual([A, B].sort());
  await shot(page, testInfo, "officer-table-filters-together");

  const position = chip(page, "Position");
  for (let i = 0; i < 4 && (await position.count()); i++) {
    await click(position.first());
  }
  await expect(position).toHaveCount(0);
  await expect.poll(listed).toEqual([A, B, D].sort());
  await click(control(page, "Clear filters"));
  await expect(anyChip(page)).toHaveCount(0);
  await expect.poll(listed).toEqual([A, B, C, D, E].sort());
  await expect(main(page).getByRole("table")).toBeVisible();
});

test("Confirm an officer who can't see a profile field can't filter by it, while one who manages the roster can", async ({
  context,
  page,
}) => {
  const hidden = await makeField("Private", { visibility: "private" });
  const limited = await officerWith("remove-members");
  const manager = await officerWith("manage-the-roster");
  const columns = async (who: { email: string }) => {
    await context.clearCookies();
    await signInAndOpen(page, who);
    const panel = await openFilter(page);
    await click(panel.getByRole("button", { name: "Add a filter" }));
    return offered(page, panel.getByRole("combobox", { name: "Column" }));
  };

  const theirs = await columns(limited);
  expect(theirs).toContain("Email");
  expect(theirs.join("\n")).not.toContain(hidden.name);
  const ours = await columns(manager);
  expect(ours).toContain(hidden.name);
});

test("Confirm the bulk bar of selected rows has no Copy emails or Copy phones", async ({
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Type${t}`);
  const officer = await officerWith("manage-the-roster");
  await Promise.all(
    ["A", "B"].map((n) =>
      makeMember({ lastName: `${n}${t}`, typeId: type.id }),
    ),
  );
  await signInAndOpen(page, officer, t);
  for (const n of ["A", "B"]) {
    await click(row(page, full(`${n}${t}`)).getByRole("checkbox"));
  }
  await expect(page.getByText("2 selected")).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit…" })).toBeVisible();
  await expect(page.getByText(/Copy (emails|phones)/)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /^Copy (emails|phones)/ }),
  ).toHaveCount(0);
  await shot(page, testInfo, "bulk-bar-without-copy");
});

test("Confirm an officer saves the current filter with a name, finds it under Saved filters, which sets the filters below it, and the saved filter picks out the members the table shows", async ({
  page,
}, testInfo) => {
  const t = tag();
  const [one, two] = await Promise.all(
    ["One", "Two"].map((n) => makeAccountType(`${n}${t}`)),
  );
  const officer = await officerWith("manage-the-roster");
  const [a, b] = await Promise.all(
    ["A", "B"].map((n) =>
      makeMember({ lastName: `${n}${t}`, typeId: one!.id }),
    ),
  );
  await makeMember({ lastName: `C${t}`, typeId: two!.id });
  const [A, B, C] = ["A", "B", "C"].map((n) => full(`${n}${t}`));
  await signInAndOpen(page, officer, t);
  const listed = async () => (await order(page, [A!, B!, C!])).sort();
  const name = `Saved ${t}`;

  let panel = await openFilter(page);
  await expect(panel.getByText("Saved filters")).toHaveCount(0);
  await chooseMany(page, "Status", [one!.name]);
  await ensureOpen(page);
  await click(control(page.getByRole("dialog").first(), "Save this filter"));
  const dialog = page.getByRole("dialog").last();
  await expect(
    dialog.getByRole("heading", { name: "Save this filter" }),
  ).toBeVisible();
  await dialog.getByRole("textbox", { name: "Name" }).fill(name);
  await shot(page, testInfo, "save-this-filter");
  await click(dialog.getByRole("button", { name: "Save filter" }));
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const savedRows = () =>
    query<{ id: string; name: string; filter: { status: string[] } }>(
      "select id, name, filter from saved_filters where member_id = $1",
      [officer.id],
    );
  await expect.poll(async () => (await savedRows()).length).toBe(1);
  const [row0] = await savedRows();
  expect(row0!.name).toBe(name);
  expect(row0!.filter.status).toEqual([one!.id]);

  await click(control(page, "Clear filters"));
  await expect.poll(listed).toEqual([A, B, C].sort());
  panel = await openPanel(page, "Filter");
  await pick(panel.getByRole("combobox", { name: "Saved filters" }), name);
  await applyFilter(page);
  await expect.poll(listed).toEqual([A, B].sort());
  await expect(chip(page, "Status").first()).toBeVisible();

  // What a group email will use is the filter's members for this officer, and
  // they are the ones the table shows.
  expect((await audienceOf(officer.id, row0!.filter)).sort()).toEqual(
    [a!.id, b!.id].sort(),
  );

  // It is still there on a fresh visit.
  await openTable(page, t);
  panel = await openPanel(page, "Filter");
  await expect(
    panel.getByRole("combobox", { name: "Saved filters" }),
  ).toBeVisible();
});

test("Confirm saving a filter under a name the officer already has, in any case, replaces that filter instead of adding another", async ({
  page,
}) => {
  const t = tag();
  const [one, two] = await Promise.all(
    ["One", "Two"].map((n) => makeAccountType(`${n}${t}`)),
  );
  const officer = await officerWith("manage-the-roster");
  await Promise.all(
    ["A", "B"].map((n, i) =>
      makeMember({ lastName: `${n}${t}`, typeId: [one, two][i]!.id }),
    ),
  );
  const name = `Juniors ${t}`;
  // An earlier filter, kept as the database holds it.
  await query(
    "insert into saved_filters (member_id, name, filter) values ($1, $2, $3::jsonb)",
    [
      officer.id,
      name,
      JSON.stringify({
        status: [one!.id],
        position: [],
        pnmClass: [],
        signedIn: "",
        bounces: false,
        twoStepOff: false,
        rows: [],
      }),
    ],
  );
  await signInAndOpen(page, officer, t);

  let panel = await openFilter(page);
  const saved = panel.getByRole("combobox", { name: "Saved filters" });
  await expect(saved).toBeVisible();
  await chooseMany(page, "Status", [two!.name]);
  await ensureOpen(page);
  await click(control(page.getByRole("dialog").first(), "Save this filter"));
  const dialog = page.getByRole("dialog").last();
  const respelled = name.toUpperCase();
  await dialog.getByRole("textbox", { name: "Name" }).fill(respelled);
  await click(dialog.getByRole("button", { name: "Save filter" }));
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const rows = () =>
    query<{ name: string; filter: { status: string[] } }>(
      "select name, filter from saved_filters where member_id = $1",
      [officer.id],
    );
  await expect.poll(async () => (await rows())[0]?.name).toBe(respelled);
  const [only, ...rest] = await rows();
  expect(rest).toEqual([]);
  expect(only!.filter.status).toContain(two!.id);
  panel = await openFilter(page);
  const choices = await offered(
    page,
    panel.getByRole("combobox", { name: "Saved filters" }),
  );
  expect(choices.filter((c) => c.toLowerCase() === name.toLowerCase())).toEqual(
    [respelled],
  );
});

test("Confirm the Members page's Filter offers only PNM class, Position and Family, with no saved filters, progress, missing fields, email bounces or copy buttons", async ({
  context,
  page,
}, testInfo) => {
  const w = await familyWorld();
  const viewer = await w.person("Vic", { signIn: true });
  await w.person("Ann");
  await signIn(context, viewer.email);
  await page.goto("/members");
  await openTab(page, new RegExp(`^Tree ${w.t}\\s*2$`));

  const panel = await openFilter(page);
  await expect(panel.getByRole("combobox")).toHaveCount(3);
  for (const label of ["PNM class", "Position", "Family"]) {
    await expect(
      panel.getByRole("combobox", { name: new RegExp(`^${label}`) }),
    ).toBeVisible();
  }
  for (const label of ["PNM class", "Position"]) {
    const field = panel.getByRole("combobox", {
      name: new RegExp(`^${label}`),
    });
    expect(
      await field.evaluate((el) => el.tagName),
      `${label} is a combobox with search, not a select`,
    ).not.toBe("SELECT");
  }
  await expect(panel.getByRole("checkbox")).toHaveCount(0);
  await expect(
    panel.getByText(
      /Saved filters|Save this filter|Copy|Progress|Missing|bounce|Status|Last signed in/i,
    ),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /^Copy (emails|phones)/ }),
  ).toHaveCount(0);
  await shot(page, testInfo, "members-filter-panel");
});

test("Confirm filtering the Members page by PNM class, Position and Family narrows the list and is kept in the address", async ({
  context,
  page,
}, testInfo) => {
  const w = await familyWorld();
  const viewer = await w.person("Vic", { signIn: true });
  const ann = await w.person("Ann");
  const bo = await w.person("Bo");
  const cy = await w.person("Cy");
  const family = await w.family("Redwood");
  await lineIn(ann, family);
  await bigOf(ann, bo);
  const chair = await makePosition(`Chair ${w.t}`);
  await hold(chair, ann.id);
  const type = await query<{ id: string }>(
    "select account_type_id as id from member_account_types where member_id = $1 limit 1",
    [bo.id],
  );
  // Bo's class is Spring 2026, the first term they have a status in.
  await sinceSpring(bo.id, type[0]!.id);

  await signIn(context, viewer.email);
  await page.goto("/members");
  await openTab(page, new RegExp(`^Tree ${w.t}\\s*4$`));
  const listed = async () =>
    (
      await Promise.all(
        [ann, bo, cy].map(async (p) =>
          (await memberEntry(page, p.name).count()) ? p.name : null,
        ),
      )
    )
      .filter(Boolean)
      .sort();
  await expect.poll(listed).toEqual([ann.name, bo.name, cy.name].sort());

  await chooseMany(page, "PNM class", ["Spring 2026"]);
  await applyFilter(page);
  await expect.poll(listed).toEqual([bo.name]);
  await expect(filterButton(page)).toHaveAccessibleName(/^Filter 1/);
  // The address keeps it: a reload shows the same narrowed list.
  await page.reload();
  await expect.poll(listed).toEqual([bo.name]);
  await expect(filterButton(page)).toHaveAccessibleName(/^Filter 1/);
  await shot(page, testInfo, "members-filtered-by-class");

  let panel = await openFilter(page);
  await click(control(panel, "Clear all"));
  await chooseIn(
    page,
    panel.getByRole("combobox", { name: /^Family/ }),
    family.name,
  );
  await applyFilter(page);
  await expect.poll(listed).toEqual([ann.name, bo.name].sort());

  await chooseMany(page, "Position", [`Chair ${w.t}`]);
  await applyFilter(page);
  await expect.poll(listed).toEqual([ann.name]);
  panel = await openFilter(page);
  await click(control(panel, "Clear all"));
  await applyFilter(page);
  await expect.poll(listed).toEqual([ann.name, bo.name, cy.name].sort());
});

test("Confirm the officer table's filter panel opens as a popover under the Filter button, 4px below and right-aligned, stays tied while the page scrolls, and closes with Filter again, Escape or a click outside; on phones it's a sheet", async ({
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Type${t}`);
  const officer = await officerWith("manage-the-roster");
  await makeMany(`Place${t}`, 60, type.id);
  await signInAndOpen(page, officer, t);
  await expectPanelPlacement(page);
  await shot(page, testInfo, "officer-table-panel-placement");
});

test("Confirm the Members page's filter panel opens as a popover under the Filter button, 4px below and right-aligned, stays tied while the page scrolls, and closes with Filter again, Escape or a click outside; on phones it's a sheet", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Crowd${t}`);
  const viewer = await makeMember({
    lastName: `Viewer${t}`,
    signIn: true,
    typeId: type.id,
  });
  await makeMany(`Place${t}`, 60, type.id);
  await signIn(context, viewer.email);
  await page.goto("/members");
  await openTab(page, new RegExp(`^Crowd${t}\\s*61$`));
  await expectPanelPlacement(page);
  await shot(page, testInfo, "members-panel-placement");
});

/** The members a saved filter picks for an officer, as a group email will ask for them. */
async function audienceOf(memberId: string, filter: unknown) {
  // Loaded when used, so a missing module fails only the test that needs it.
  const access = "../../server/permissions/check.ts";
  const members = "../../server/members/filter-members.ts";
  const { loadAccess } = await import(/* @vite-ignore */ access);
  const { filterMembers } = await import(/* @vite-ignore */ members);
  // Listing members signs a link for each profile photo, and other tests leave
  // photos in the shared database. The test workers don't get the app servers'
  // storage settings, so these are made-up ones; nothing is sent anywhere.
  const storage = {
    R2_ACCOUNT_ID: "e2e-account",
    R2_BUCKET: "hq-e2e-private",
    R2_ACCESS_KEY_ID: "FAKEACCESSKEY",
    R2_SECRET_ACCESS_KEY: "fake-secret-key",
  };
  const before = Object.keys(storage).map(
    (name) => [name, process.env[name]] as const,
  );
  Object.assign(process.env, storage);
  try {
    return (await filterMembers(
      getDb(),
      await loadAccess(getDb(), memberId),
      filter,
    )) as string[];
  } finally {
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}
