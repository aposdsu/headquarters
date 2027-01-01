import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  auditLog,
  grants,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import { shortTime } from "../../server/audit-rows.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { openWithoutScripts, topOf } from "./first-drawing-helpers";
import { withoutJavaScript } from "./forms-without-javascript-helpers";
import { expectHydrated } from "./people-import-helpers";
import { makeMember, tag, THIS_TERM } from "./roster-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";

// The audit log as a sortable, searchable table with an entry panel, at
// /admin/audit. Every e2e spec shares one seeded database that other specs also
// write audit entries into, so each test makes its own people and records with
// names no other test uses, narrows the list by the test's tag, and finds its
// rows by it. Entries seeded here use the columns an entry has always had, so
// they read as entries from before values were kept (blank Field, Before and
// After); entries whose Before and After matter are made through the real
// screens, so they are written the way the app writes them.
//
// Assumed labels: the toolbar has a searchbox named "Search", the selects
// "Person", "Action", "Type" and "Dates", and a "View" menu with "Compact",
// "Comfortable", "Group by" choices (None, Day, Person, Record) and a checkbox
// per column. Rows per page is a select named "Rows per page". "Download CSV"
// is in the header. The entry panel's labels are the ones the design names.

needsDatabase();

const PATH = "/admin/audit";
const main = (page: Page) => page.getByRole("main");
// The app compares years in the chapter's time zone, so the current year must too.
const HERE = Number(
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
  }).format(new Date()),
);
// Seeds sit in March/April, so before that date in the chapter's year they
// would be in the future (and sort above entries made now). Use the latest
// such year that keeps every seed at least ten days in the past.
const YEAR = Date.now() > Date.UTC(HERE, 2, 29) ? HERE : HERE - 1;
// A time as the app shows it: the year is included when it isn't this one.
const shown = (iso: string) =>
  shortTime(new Date(iso), "America/Los_Angeles", new Date());

type Seed = {
  id?: string;
  at: string;
  actorId: string;
  record: string;
  recordId?: string;
  action?: string;
  role?: "admin";
  verb?: "changed";
  field?: string;
  before?: string;
  after?: string;
};

async function seed(entries: Seed[]) {
  await getDb()
    .insert(auditLog)
    .values(
      entries.map((e) => ({
        ...(e.id ? { id: e.id } : {}),
        at: new Date(e.at),
        actorMemberId: e.actorId,
        action: e.action ?? "groups.rename",
        summary: `Renamed ${e.record}`,
        recordType: "group",
        recordId: e.recordId ?? randomUUID(),
        recordName: e.record,
        ...(e.role ? { actorRole: e.role } : {}),
        ...(e.verb ? { verb: e.verb } : {}),
        ...(e.field ? { field: e.field } : {}),
        ...(e.before ? { before: e.before } : {}),
        ...(e.after ? { after: e.after } : {}),
      })),
    );
}

/** A member with a sign-in whose only grant is "See the audit log" this term. */
async function makeReader(lastName: string) {
  const reader = await makeMember({ lastName, signIn: true });
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Audit ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "see-the-audit-log" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: reader.id });
  return reader;
}

async function open(page: Page, query = "") {
  await page.goto(`${PATH}${query}`);
  await expect(
    main(page).getByRole("heading", { name: "Audit log" }),
  ).toBeVisible();
}

const searchBox = (page: Page) =>
  main(page).getByRole("searchbox", { name: "Search" });

const table = (page: Page) => main(page).getByRole("table").first();
const rowsOf = (page: Page, word: string) =>
  table(page).getByRole("row").filter({ hasText: word });

async function narrowTo(page: Page, word: string) {
  await searchBox(page).fill(word);
  await expect(main(page).getByText(/\d+ changes? match/)).toBeVisible();
  // The count shows before the debounced search narrows the rows, so wait for
  // the rows themselves.
  await expect(rowsOf(page, word).first()).toBeVisible();
}

const headerOf = (page: Page, name: string) =>
  table(page).getByRole("columnheader", { name: new RegExp(`^${name}\\b`) });

/** A row's text under one column, found by the column's place in the header. */
async function cellOf(page: Page, row: Locator, column: string) {
  const heads = (
    await table(page).getByRole("columnheader").allInnerTexts()
  ).map((h) => h.trim());
  const at = heads.findIndex(
    (h) => h === column || h.startsWith(`${column}\n`),
  );
  expect(at, `column ${column} in ${heads.join(", ")}`).toBeGreaterThanOrEqual(
    0,
  );
  return (await row.getByRole("cell").nth(at).innerText()).trim();
}

/** The records the narrowed table shows, top to bottom. */
async function recordsShown(page: Page, word: string) {
  const out: string[] = [];
  for (const row of await rowsOf(page, word).all()) {
    out.push(await cellOf(page, row, "Record"));
  }
  return out;
}

/** Picks from one of the toolbar's selects, native or the app's own. */
async function choose(page: Page, field: string, option: string) {
  const control = main(page).getByRole("combobox", { name: field });
  if ((await control.evaluate((el) => el.tagName)) === "SELECT") {
    await control.selectOption({ label: option });
    return;
  }
  await click(control);
  await click(page.getByRole("option", { name: option, exact: true }));
}

async function openView(page: Page) {
  await click(main(page).getByRole("button", { name: "View" }));
}

const viewChoice = (page: Page, name: string | RegExp) =>
  page
    .getByRole("menuitemradio", { name })
    .or(page.getByRole("menuitemcheckbox", { name }))
    .or(page.getByRole("radio", { name }))
    .or(page.getByRole("checkbox", { name }))
    .or(page.getByRole("menuitem", { name }))
    .first();

const FORBIDDEN_CONTROL = /\b(edit|delete|remove|undo)\b/i;

test("Confirm the log opens as a table with Time, Person, Action, Record, Field, Before and After, newest first, with Role and Type left to View and a cell with nothing to say blank", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones read a row each, not a table.");
  const t = tag();
  const actor = await makeMember({ firstName: "Quinn", lastName: `Cols${t}` });
  await seed([
    {
      at: `${YEAR}-03-14T20:00:00Z`,
      actorId: actor.id,
      record: `Old flyer ${t}`,
    },
    {
      at: `${YEAR}-03-14T22:00:00Z`,
      actorId: actor.id,
      record: `Mid flyer ${t}`,
      verb: "changed",
      field: `Title ${t}`,
      before: `Spring ${t}`,
      after: `Autumn ${t}`,
    },
    // 16:41 UTC is 9:41 AM in Pacific time (daylight saving).
    {
      at: `${YEAR}-03-15T16:41:00Z`,
      actorId: actor.id,
      record: `New flyer ${t}`,
    },
  ]);
  await signIn(context, SEEDED.admin);
  await open(page);
  await narrowTo(page, t);

  for (const name of [
    "Time",
    "Person",
    "Action",
    "Record",
    "Field",
    "Before",
    "After",
  ]) {
    await expect(headerOf(page, name)).toBeVisible();
  }
  await expect(headerOf(page, "Role")).toHaveCount(0);
  await expect(headerOf(page, "Type")).toHaveCount(0);
  await expect(headerOf(page, "Time")).toHaveAttribute(
    "aria-sort",
    "descending",
  );

  await expect
    .poll(() => recordsShown(page, t))
    .toEqual([`New flyer ${t}`, `Mid flyer ${t}`, `Old flyer ${t}`]);
  const newest = rowsOf(page, `New flyer ${t}`);
  expect(await cellOf(page, newest, "Time")).toBe(
    shown(`${YEAR}-03-15T16:41:00Z`),
  );
  expect(await cellOf(page, newest, "Person")).toBe(`Quinn Cols${t}`);
  // An entry from before values were kept has nothing to put in these.
  for (const column of ["Field", "Before", "After"]) {
    expect(await cellOf(page, newest, column)).toBe("");
  }
  // An entry that kept them shows each one in its own cell.
  const mid = rowsOf(page, `Mid flyer ${t}`);
  expect(await cellOf(page, mid, "Field")).toBe(`Title ${t}`);
  expect(await cellOf(page, mid, "Before")).toBe(`Spring ${t}`);
  expect(await cellOf(page, mid, "After")).toBe(`Autumn ${t}`);

  await openView(page);
  await viewChoice(page, "Role").check();
  await viewChoice(page, "Type").check();
  await page.keyboard.press("Escape");
  await expect(headerOf(page, "Role")).toBeVisible();
  await expect(headerOf(page, "Type")).toBeVisible();
  await shot(page, testInfo, "audit-log-table-columns");
});

test("Confirm pressing Time, Person, Action, Record or Type sorts the list and pressing again reverses it, while Before and After don't sort", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones sort from the Sort button.");
  const t = tag();
  const first = await makeMember({ firstName: "Aaron", lastName: `Aaa${t}` });
  const last = await makeMember({ firstName: "Zed", lastName: `Zzz${t}` });
  await seed([
    { at: `${YEAR}-03-10T10:00:00Z`, actorId: last.id, record: `Bravo ${t}` },
    {
      at: `${YEAR}-03-11T10:00:00Z`,
      actorId: first.id,
      record: `Charlie ${t}`,
    },
    { at: `${YEAR}-03-12T10:00:00Z`, actorId: last.id, record: `Alpha ${t}` },
  ]);
  await signIn(context, SEEDED.admin);
  await open(page);
  await narrowTo(page, t);
  const order = () => recordsShown(page, t);
  const press = async (name: string) => {
    const head = headerOf(page, name);
    const button = head.getByRole("button");
    await click((await button.count()) ? button.first() : head);
  };

  await expect
    .poll(order)
    .toEqual([`Alpha ${t}`, `Charlie ${t}`, `Bravo ${t}`]);

  await press("Time");
  await expect(headerOf(page, "Time")).toHaveAttribute(
    "aria-sort",
    "ascending",
  );
  await expect
    .poll(order)
    .toEqual([`Bravo ${t}`, `Charlie ${t}`, `Alpha ${t}`]);
  await press("Time");
  await expect(headerOf(page, "Time")).toHaveAttribute(
    "aria-sort",
    "descending",
  );
  await expect
    .poll(order)
    .toEqual([`Alpha ${t}`, `Charlie ${t}`, `Bravo ${t}`]);

  await press("Record");
  await expect(headerOf(page, "Record")).toHaveAttribute(
    "aria-sort",
    "ascending",
  );
  await expect
    .poll(order)
    .toEqual([`Alpha ${t}`, `Bravo ${t}`, `Charlie ${t}`]);
  await press("Record");
  await expect(headerOf(page, "Record")).toHaveAttribute(
    "aria-sort",
    "descending",
  );
  await expect
    .poll(order)
    .toEqual([`Charlie ${t}`, `Bravo ${t}`, `Alpha ${t}`]);

  await press("Person");
  await expect(headerOf(page, "Person")).toHaveAttribute(
    "aria-sort",
    "ascending",
  );
  // Aaron's one entry comes before Zed's two; Zed's tie stays newest first.
  await expect
    .poll(order)
    .toEqual([`Charlie ${t}`, `Alpha ${t}`, `Bravo ${t}`]);
  await press("Person");
  await expect(headerOf(page, "Person")).toHaveAttribute(
    "aria-sort",
    "descending",
  );
  await expect
    .poll(order)
    .toEqual([`Alpha ${t}`, `Bravo ${t}`, `Charlie ${t}`]);
  await shot(page, testInfo, "audit-log-sorted-by-person");

  // Action sorts too, and so does Type once View shows it.
  await press("Action");
  await expect(headerOf(page, "Action")).toHaveAttribute(
    "aria-sort",
    "ascending",
  );
  await press("Action");
  await expect(headerOf(page, "Action")).toHaveAttribute(
    "aria-sort",
    "descending",
  );
  await openView(page);
  await viewChoice(page, "Type").check();
  await page.keyboard.press("Escape");
  await press("Type");
  await expect(headerOf(page, "Type")).toHaveAttribute(
    "aria-sort",
    "ascending",
  );

  // Values have no order between them.
  for (const name of ["Before", "After"]) {
    await expect(headerOf(page, name).getByRole("button")).toHaveCount(0);
    await expect(headerOf(page, name)).not.toHaveAttribute("aria-sort", /.+/);
  }
});

test("Confirm searching and filtering by person, action, type and dates leaves only matching entries with their count, Clear filters, and the view in the address", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones filter from the Filter panel.");
  const t = tag();
  const ana = await makeMember({ firstName: "Ana", lastName: `Find${t}` });
  const ben = await makeMember({ firstName: "Ben", lastName: `Find${t}` });
  await seed([
    { at: `${YEAR}-03-10T10:00:00Z`, actorId: ana.id, record: `Rota ${t}` },
    { at: `${YEAR}-03-11T10:00:00Z`, actorId: ana.id, record: `Menu ${t}` },
    { at: `${YEAR}-03-12T10:00:00Z`, actorId: ben.id, record: `Rota ${t}` },
  ]);
  await signIn(context, SEEDED.admin);
  await open(page);
  const count = (n: number) =>
    main(page).getByText(`${n} change${n === 1 ? "" : "s"} match`);

  await narrowTo(page, `Rota ${t}`);
  await expect(count(2)).toBeVisible();
  await expect(rowsOf(page, t)).toHaveCount(2);
  await expect(page).toHaveURL(
    new RegExp(encodeURIComponent(`Rota ${t}`).replace(/%20/g, "(%20|\\+)")),
  );

  await choose(page, "Person", `Ben Find${t}`);
  await expect(count(1)).toBeVisible();
  await expect(rowsOf(page, t)).toHaveCount(1);
  expect(await cellOf(page, rowsOf(page, t).first(), "Person")).toBe(
    `Ben Find${t}`,
  );
  await shot(page, testInfo, "audit-log-filtered");

  // The address keeps the view: opened fresh, it shows the same narrowing.
  await page.reload();
  await expect(count(1)).toBeVisible();
  await expect(searchBox(page)).toHaveValue(`Rota ${t}`);

  await click(main(page).getByRole("button", { name: "Clear filters" }));
  await expect(
    main(page)
      .getByText(/\d+ changes?$/)
      .first(),
  ).toBeVisible();
  await expect(main(page).getByText(/changes? match/)).toHaveCount(0);

  // Dates: entries seeded in March are outside the last 7 days.
  await narrowTo(page, t);
  await choose(page, "Dates", "Today");
  await expect(main(page).getByText("No changes match")).toBeVisible();
  await choose(page, "Dates", "Any time");
  await expect(rowsOf(page, t)).toHaveCount(3);

  // The selects name what's in them first, and offer the people who aren't members.
  const person = main(page).getByRole("combobox", { name: "Person" });
  await click(person);
  const people = page.getByRole("listbox", { name: "People" });
  await expect(
    people.getByRole("option", { name: "System admin", exact: true }),
  ).toBeVisible();
  await expect(
    people.getByRole("option", { name: "A developer", exact: true }),
  ).toBeVisible();
  await expect(
    people.getByRole("option", { name: "The app", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  const type = main(page).getByRole("combobox", { name: "Type" });
  await click(type);
  for (const name of ["Setting", "Feature switch", "Term"]) {
    await expect(type.getByRole("option", { name, exact: true })).toHaveCount(
      1,
    );
  }
  await page.keyboard.press("Escape");
});

test("Confirm a search that matches nothing says No changes match, suggests fewer filters and Clear filters brings the list back", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "The phone layout has its own test.");
  await signIn(context, SEEDED.admin);
  await open(page);
  await searchBox(page).fill(`nothing-${tag()}-matches`);
  await expect(main(page).getByText("No changes match")).toBeVisible();
  await expect(
    main(page).getByText("Try another word, or fewer filters."),
  ).toBeVisible();
  await shot(page, testInfo, "audit-log-nothing-found");
  await click(main(page).getByRole("button", { name: "Clear filters" }).last());
  await expect(main(page).getByText("No changes match")).toHaveCount(0);
  await expect(table(page).getByRole("row").nth(1)).toBeVisible();
});

test("Confirm pressing an entry opens all of it beside the list, with the other changes to its record, Up and Down stepping through and the list still working", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    isPhone(page),
    "Phones open entries as a sheet, in their own test.",
  );
  const t = tag();
  const actor = await makeMember({
    firstName: "Morgan",
    lastName: `Panel${t}`,
  });
  const recordId = randomUUID();
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  const lone = randomUUID();
  await seed([
    {
      id: ids[0],
      at: `${YEAR}-03-15T16:00:07Z`,
      actorId: actor.id,
      record: `Uploads ${t}`,
      recordId,
    },
    {
      id: ids[1],
      at: `${YEAR}-03-16T16:00:00Z`,
      actorId: actor.id,
      record: `Uploads ${t}`,
      recordId,
    },
    {
      id: ids[2],
      at: `${YEAR}-03-17T16:00:00Z`,
      actorId: actor.id,
      record: `Uploads ${t}`,
      recordId,
    },
    {
      id: lone,
      at: `${YEAR}-03-18T16:00:00Z`,
      actorId: actor.id,
      record: `Blog ${t}`,
    },
  ]);
  await signIn(context, SEEDED.admin);
  await open(page);
  await narrowTo(page, t);

  await click(rowsOf(page, `Uploads ${t}`).last().getByRole("cell").nth(0));
  const m = main(page);
  // Everything this older entry has (it kept no verb, field, values or role, so
  // those are left out), with the time in full (seconds, year and zone).
  for (const label of ["Time", "Person", "Type", "Record", "Entry ID"]) {
    await expect(page.getByText(label, { exact: true }).last()).toBeVisible();
  }
  await expect(page.getByText(ids[0]!)).toBeVisible();
  await expect(page.getByText(/9:00:07 AM/).first()).toBeVisible();
  await expect(page.getByText(/P[DS]T|Pacific/).first()).toBeVisible();
  await expect(page.getByText(`Morgan Panel${t}`).first()).toBeVisible();
  await expect(page.getByText(`Other changes to Uploads ${t}`)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Filter by person" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Filter by record" }),
  ).toBeVisible();
  await shot(page, testInfo, "audit-log-entry-panel");

  // The list beside it still sorts, and pressing another row changes the panel.
  await click(headerOf(page, "Record").getByRole("button"));
  await expect(headerOf(page, "Record")).toHaveAttribute(
    "aria-sort",
    "ascending",
  );
  await click(rowsOf(page, `Blog ${t}`).first().getByRole("cell").nth(0));
  await expect(page.getByText(lone)).toBeVisible();
  await expect(page.getByText(ids[0]!)).toHaveCount(0);
  await expect(page.getByText("None.")).toBeVisible();

  // Down and Up step through the list in its order.
  await click(rowsOf(page, `Uploads ${t}`).first().getByRole("cell").nth(0));
  const shown = await recordsShown(page, t);
  expect(shown.length).toBe(4);
  const openId = async () => {
    for (const id of [...ids, lone]) {
      if (await page.getByText(id).count()) return id;
    }
    return null;
  };
  const before = await openId();
  await page.keyboard.press("ArrowDown");
  await expect.poll(openId).not.toBe(before);
  const after = await openId();
  await page.keyboard.press("ArrowUp");
  await expect.poll(openId).toBe(before);
  expect(after).not.toBeNull();

  // An entry listed under "Other changes to" opens in the panel.
  await click(rowsOf(page, `Uploads ${t}`).first().getByRole("cell").nth(0));
  const others = page.getByText(`Other changes to Uploads ${t}`);
  await expect(others).toBeVisible();
  const openedNow = await openId();
  const listed = ids.filter((id) => id !== openedNow);
  await click(
    page
      .getByRole("button", { name: /Mar \d+/ })
      .or(page.getByRole("link", { name: /Mar \d+/ }))
      .first(),
  );
  await expect.poll(openId).not.toBe(openedNow);
  expect(listed).toContain(await openId());
  await click(page.getByRole("button", { name: "Filter by record" }));
  await expect(
    m.getByText("2 changes match").or(m.getByText("3 changes match")),
  ).toBeVisible();
  await expect(rowsOf(page, `Blog ${t}`)).toHaveCount(0);
});

test("Confirm an entry that kept its role, verb, field and values shows every fact in the panel", async ({
  context,
  page,
}) => {
  test.skip(
    isPhone(page),
    "Phones open entries as a sheet, in their own test.",
  );
  const t = tag();
  const actor = await makeMember({
    firstName: "Morgan",
    lastName: `Facts${t}`,
  });
  const id = randomUUID();
  await seed([
    {
      id,
      at: `${YEAR}-03-15T16:00:07Z`,
      actorId: actor.id,
      record: `Uploads ${t}`,
      role: "admin",
      verb: "changed",
      field: `Document size ${t}`,
      before: `25 MB ${t}`,
      after: `10 MB ${t}`,
    },
  ]);
  await signIn(context, SEEDED.admin);
  await open(page);
  await narrowTo(page, t);

  await click(rowsOf(page, `Uploads ${t}`).first().getByRole("cell").nth(0));
  for (const label of [
    "Time",
    "Person",
    "Role",
    "Action",
    "Type",
    "Record",
    "Field",
    "Before",
    "After",
    "Entry ID",
  ]) {
    await expect(page.getByText(label, { exact: true }).last()).toBeVisible();
  }
  // Each fact's value: the time with seconds and zone, then the rest.
  await expect(page.getByText(/9:00:07 AM/).first()).toBeVisible();
  await expect(page.getByText(/P[DS]T|Pacific/).first()).toBeVisible();
  await expect(page.getByText(`Morgan Facts${t}`).first()).toBeVisible();
  await expect(page.getByText("Admin", { exact: true }).last()).toBeVisible();
  await expect(page.getByText("Changed", { exact: true }).last()).toBeVisible();
  await expect(page.getByText("Group", { exact: true }).last()).toBeVisible();
  await expect(page.getByText(`Uploads ${t}`).last()).toBeVisible();
  await expect(page.getByText(`Document size ${t}`).last()).toBeVisible();
  await expect(page.getByText(`25 MB ${t}`).last()).toBeVisible();
  await expect(page.getByText(`10 MB ${t}`).last()).toBeVisible();
  await expect(page.getByText(id)).toBeVisible();
});

test("Confirm Filter by person in an entry closes it and narrows the list to that person", async ({
  context,
  page,
}) => {
  test.skip(
    isPhone(page),
    "Phones open entries as a sheet, in their own test.",
  );
  const t = tag();
  const ana = await makeMember({ firstName: "Ana", lastName: `Who${t}` });
  const ben = await makeMember({ firstName: "Ben", lastName: `Who${t}` });
  const target = randomUUID();
  await seed([
    {
      id: target,
      at: `${YEAR}-03-10T10:00:00Z`,
      actorId: ana.id,
      record: `One ${t}`,
    },
    { at: `${YEAR}-03-11T10:00:00Z`, actorId: ana.id, record: `Two ${t}` },
    { at: `${YEAR}-03-12T10:00:00Z`, actorId: ben.id, record: `Three ${t}` },
  ]);
  await signIn(context, SEEDED.admin);
  await open(page);
  await narrowTo(page, t);
  await click(rowsOf(page, `One ${t}`).first().getByRole("cell").nth(0));
  await expect(page.getByText(target)).toBeVisible();
  await click(page.getByRole("button", { name: "Filter by person" }));
  await expect(page.getByText(target)).toHaveCount(0);
  await expect(main(page).getByText("2 changes match")).toBeVisible();
  await expect(rowsOf(page, `Three ${t}`)).toHaveCount(0);
});

test("Confirm the View menu's row height, grouping and columns change the table and are still chosen on another computer", async ({
  browser,
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "View is for the table.");
  const t = tag();
  const reader = await makeReader(`Views${t}`);
  const ana = await makeMember({ firstName: "Ana", lastName: `Grp${t}` });
  const ben = await makeMember({ firstName: "Ben", lastName: `Grp${t}` });
  await seed([
    { at: `${YEAR}-03-10T10:00:00Z`, actorId: ana.id, record: `Rota ${t}` },
    { at: `${YEAR}-03-11T10:00:00Z`, actorId: ana.id, record: `Menu ${t}` },
    { at: `${YEAR}-03-12T10:00:00Z`, actorId: ben.id, record: `Rota ${t}` },
  ]);
  await signIn(context, reader.email);
  await open(page);
  await narrowTo(page, t);
  const rowHeight = async () =>
    Math.round((await rowsOf(page, t).first().boundingBox())!.height);

  // Compact rows are 32px and comfortable ones 44px.
  expect(Math.abs((await rowHeight()) - 32)).toBeLessThanOrEqual(1);
  await openView(page);
  await viewChoice(page, "Comfortable").click();
  await page.keyboard.press("Escape");
  await expect.poll(rowHeight).toBeGreaterThanOrEqual(43);
  expect(Math.abs((await rowHeight()) - 44)).toBeLessThanOrEqual(1);

  // Grouping by person puts a header with its count over each person's rows and drops the Person column.
  await openView(page);
  await viewChoice(page, "Person").click();
  await page.keyboard.press("Escape");
  await expect(headerOf(page, "Person")).toHaveCount(0);
  await expect(table(page).getByText(`Ana Grp${t}`)).toBeVisible();
  await expect(table(page).getByText(`Ben Grp${t}`)).toBeVisible();
  await expect(
    table(page).getByText(/^Ana Grp\w+\s*·?\s*2$|Ana Grp\w+.*\b2\b/),
  ).toBeVisible();
  await openView(page);
  await viewChoice(page, "Role").check();
  await page.keyboard.press("Escape");
  await expect(headerOf(page, "Role")).toBeVisible();
  await shot(page, testInfo, "audit-log-view-choices");

  // A second computer, signing in fresh, finds the same choices.
  const elsewhere = await browser.newContext({ viewport: page.viewportSize() });
  try {
    await signIn(elsewhere, reader.email);
    const other = await elsewhere.newPage();
    await open(other);
    await narrowTo(other, t);
    await expect(headerOf(other, "Role")).toBeVisible();
    await expect(headerOf(other, "Person")).toHaveCount(0);
    await expect
      .poll(async () =>
        // A group's header row is 32px whatever the rows are.
        Math.round(
          (await rowsOf(other, `Rota ${t}`).first().boundingBox())!.height,
        ),
      )
      .toBeGreaterThanOrEqual(43);
  } finally {
    await elsewhere.close();
  }
});

test("Confirm the Rows per page chosen on the audit log is still chosen after signing in again on another computer", async ({
  browser,
  context,
  page,
}) => {
  test.skip(isPhone(page), "Phones show more instead of paging.");
  const t = tag();
  const reader = await makeReader(`Paging${t}`);
  const actor = await makeMember({ firstName: "Pia", lastName: `Many${t}` });
  await seed(
    Array.from({ length: 120 }, (_, i) => ({
      at: new Date(Date.UTC(YEAR, 2, 1, 10, 0, 0) + i * 60_000).toISOString(),
      actorId: actor.id,
      record: `Item${String(i).padStart(3, "0")} ${t}`,
    })),
  );
  await signIn(context, reader.email);
  await open(page);
  await narrowTo(page, t);
  const field = (p: Page) =>
    main(p).getByRole("combobox", { name: "Rows per page" });
  const offered = (await field(page).locator("option").allInnerTexts()).map(
    (o) => o.trim(),
  );
  expect(offered).toEqual(["50", "100", "250", "500"]);
  await expect(rowsOf(page, t)).toHaveCount(50);
  await field(page).selectOption({ label: "100" });
  await expect(rowsOf(page, t)).toHaveCount(100);

  // Signing in on another computer (a browser with nothing kept) reads it from the server.
  const elsewhere = await browser.newContext({ viewport: page.viewportSize() });
  try {
    await signIn(elsewhere, reader.email);
    const other = await elsewhere.newPage();
    await open(other);
    await narrowTo(other, t);
    await expect(field(other)).toHaveValue(/100/);
    await expect(rowsOf(other, t)).toHaveCount(100);
  } finally {
    await elsewhere.close();
  }
});

test("Confirm Download CSV has every matching entry, not only the page, with all the columns, the entry ID and the time in full with its zone, and the download is itself logged", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "The CSV is the same from a phone's icon button.");
  const t = tag();
  const reader = await makeReader(`Csv${t}`);
  const actor = await makeMember({ firstName: "Cy", lastName: `Rows${t}` });
  const firstId = randomUUID();
  await seed(
    Array.from({ length: 60 }, (_, i) => ({
      id: i === 0 ? firstId : undefined,
      at: new Date(Date.UTC(YEAR, 2, 1, 17, 41, 9) + i * 60_000).toISOString(),
      actorId: actor.id,
      record: `Row${String(i).padStart(2, "0")} ${t}`,
    })),
  );
  const logged = async () =>
    Number(
      (
        await getDb().$client.query(
          "select count(*)::int as n from audit_log where actor_member_id = $1",
          [reader.id],
        )
      ).rows[0].n,
    );
  expect(await logged()).toBe(0);

  await signIn(context, reader.email);
  await open(page);
  await narrowTo(page, t);
  await expect(rowsOf(page, t)).toHaveCount(50);

  const download = page.waitForEvent("download");
  await click(main(page).getByRole("button", { name: "Download CSV" }));
  const file = await download;
  expect(file.suggestedFilename()).toMatch(
    /^audit-log-\d{4}-\d{2}-\d{2}\.csv$/,
  );
  await expect(
    page.getByText(/^Downloaded audit-log-\d{4}-\d{2}-\d{2}\.csv\.$/),
  ).toBeVisible();
  const text = (
    await (
      await import("node:fs/promises")
    ).readFile((await file.path())!, "utf8")
  ).replace(/^\uFEFF/, "");
  const lines = text.trim().split(/\r?\n/);
  const head = lines[0]!;
  for (const column of [
    "Time",
    "Person",
    "Role",
    "Action",
    "Type",
    "Record",
    "Field",
    "Before",
    "After",
    "Entry ID",
  ]) {
    expect(head, `CSV header names ${column}`).toContain(column);
  }
  const mine = lines.slice(1).filter((l) => l.includes(t));
  expect(mine).toHaveLength(60);
  const first = mine.find((l) => l.includes(firstId))!;
  expect(first, "the entry ID is in its row").toBeTruthy();
  expect(first).toContain(`Cy Rows${t}`);
  // 17:41:09 UTC on March 1 is 09:41:09 in Pacific standard time; the file says which zone it is in.
  expect(first).toMatch(/09:41:09/);
  expect(first).toMatch(/-08:00/);
  await shot(page, testInfo, "audit-log-csv-downloaded");

  // Taking the history out of the app is itself recorded, under the reader's name.
  await expect.poll(logged).toBe(1);
  await page.reload();
  await expect(main(page).getByText(`Csv${t}`).first()).toBeVisible();
});

test("Confirm renaming a role is recorded with its old and new name in Before and After", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "The columns are read on a computer.");
  const t = tag();
  const oldName = `Helpers ${t}`;
  const newName = `Assistants ${t}`;
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: oldName })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "share-calendars" });
  try {
    await signIn(context, SEEDED.admin);
    await page.goto(`/permissions/roles/${role!.id}`);
    await expectHydrated(page.getByRole("button", { name: "Save changes" }));
    await page.getByLabel("Name").fill(newName);
    await click(page.getByRole("button", { name: "Save changes" }));
    const confirmSave = page
      .getByRole("dialog")
      .or(page.getByRole("alertdialog"))
      .first()
      .getByRole("button", { name: "Save changes" });
    const renamed = page
      .getByRole("link", { name: new RegExp(newName) })
      .first();
    await expect(confirmSave.or(renamed)).toBeVisible({ timeout: 30_000 });
    if (await confirmSave.isVisible()) await click(confirmSave);
    await expect(renamed).toBeVisible({ timeout: 30_000 });

    await open(page);
    await narrowTo(page, t);
    const row = rowsOf(page, t).first();
    expect(await cellOf(page, row, "Action")).toBe("Changed");
    expect(await cellOf(page, row, "Before")).toContain(oldName);
    expect(await cellOf(page, row, "After")).toContain(newName);
    await click(row.getByRole("cell").nth(0));
    await expect(
      page
        .getByText(`Changed ${newName}`)
        .or(page.getByText(`Changed ${oldName}`))
        .first(),
    ).toBeVisible();
    await expect(page.getByText(oldName).first()).toBeVisible();
    await shot(page, testInfo, "audit-log-role-before-after");
  } finally {
    await db.delete(roles).where(eq(roles.id, role!.id));
  }
});

test("Confirm changing a member's phone is recorded as a change to that field, with nothing kept in the table and Not kept, to protect it in the entry, and no copy of either number anywhere", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "The columns are read on a computer.");
  const t = tag();
  const oldTail = `01${Math.floor(Math.random() * 90 + 10)}`;
  const newTail = `02${Math.floor(Math.random() * 90 + 10)}`;
  const oldPhone = `212-555-${oldTail}`;
  const newPhone = `212-555-${newTail}`;
  // The app may write the digits with any formatting, so look for the last
  // seven digits in each of the ways they could be spelled.
  const forms = (tail: string) => [
    `555-${tail}`,
    `555${tail}`,
    `555 ${tail}`,
    `555.${tail}`,
  ];
  const kept = [...forms(oldTail), ...forms(newTail)];
  const me = await makeMember({
    firstName: "Alexandra",
    lastName: `Secret${t}`,
    phone: oldPhone,
    signIn: true,
  });
  await signIn(context, me.email);
  await page.goto(`/members/${me.id}/edit`);
  await expectHydrated(page.getByRole("button", { name: /^Save/ }));
  await page.getByLabel(/phone/i).fill(newPhone);
  await click(page.getByRole("button", { name: /^Save/ }));
  await expect(page).toHaveURL(new RegExp(`/members/${me.id}$`), {
    timeout: 30_000,
  });

  const { rows } = await getDb().$client.query(
    "select count(*)::int as n from audit_log where audit_log::text like any (select '%' || unnest($1::text[]) || '%')",
    [kept],
  );
  expect(rows[0].n, "neither number is kept in any entry").toBe(0);

  await page.context().clearCookies();
  await signIn(context, SEEDED.admin);
  await open(page);
  await narrowTo(page, `Secret${t}`);
  const row = rowsOf(page, `Secret${t}`).first();
  expect(await cellOf(page, row, "Field")).toMatch(/phone/i);
  expect(await cellOf(page, row, "Before")).toBe("");
  expect(await cellOf(page, row, "After")).toBe("");
  await click(row.getByRole("cell").nth(0));
  await expect(page.getByText("Not kept, to protect it")).toHaveCount(2);
  for (const form of kept) {
    await expect(page.getByText(form)).toHaveCount(0);
  }
  await shot(page, testInfo, "audit-log-not-kept");
});

test("Confirm entries offer no way to edit or delete them, in the table, the entry or the menu", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "The same page serves every width.");
  const t = tag();
  const actor = await makeMember({ firstName: "Una", lastName: `Fixed${t}` });
  await seed([
    { at: `${YEAR}-03-10T10:00:00Z`, actorId: actor.id, record: `Locked ${t}` },
  ]);
  await signIn(context, SEEDED.admin);
  await open(page);
  await narrowTo(page, t);
  const forbidden = (scope: Locator | Page) =>
    scope
      .getByRole("button", { name: FORBIDDEN_CONTROL })
      .or(scope.getByRole("menuitem", { name: FORBIDDEN_CONTROL }))
      .or(scope.getByRole("link", { name: FORBIDDEN_CONTROL }));
  await expect(forbidden(table(page))).toHaveCount(0);
  await click(rowsOf(page, t).first().getByRole("cell").nth(0));
  await expect(page.getByText("Entry ID")).toBeVisible();
  await expect(
    forbidden(page.locator("body")).filter({ hasNotText: /Clear filters/ }),
  ).toHaveCount(0);
  // The page itself has no write route for an entry.
  const response = await page.request.delete(`${PATH}`);
  expect(response.status()).toBeGreaterThanOrEqual(400);
});

test("Confirm on a tablet the table shows Time, Person, Action, Record and Field in rows made for a finger", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "The tablet width is set in the test.");
  const t = tag();
  const actor = await makeMember({ firstName: "Tab", lastName: `Let${t}` });
  await seed([
    { at: `${YEAR}-03-10T10:00:00Z`, actorId: actor.id, record: `Slate ${t}` },
  ]);
  await page.setViewportSize({ width: 820, height: 1100 });
  await signIn(context, SEEDED.admin);
  await open(page);
  await searchBox(page).fill(t);
  await expect(rowsOf(page, t)).toHaveCount(1);
  for (const name of ["Time", "Person", "Action", "Record", "Field"]) {
    await expect(headerOf(page, name)).toBeVisible();
  }
  for (const name of ["Before", "After", "Role", "Type"]) {
    await expect(headerOf(page, name)).toHaveCount(0);
  }
  await expect(
    main(page).getByRole("button", { name: /^Filter/ }),
  ).toBeVisible();
  expect(
    Math.abs((await rowsOf(page, t).first().boundingBox())!.height - 44),
  ).toBeLessThanOrEqual(1);
  await shot(page, testInfo, "audit-log-tablet");
});

test("Confirm on a phone each entry is a row with Sort and Filter, and pressing one opens it as a sheet", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "This is the phone layout.");
  const t = tag();
  const actor = await makeMember({
    firstName: "Morgan",
    lastName: `Ellis${t}`,
  });
  const id = randomUUID();
  await seed([
    {
      id,
      at: `${YEAR}-03-15T16:12:00Z`,
      actorId: actor.id,
      record: `Uploads ${t}`,
    },
  ]);
  await signIn(context, SEEDED.admin);
  await open(page);
  await expect(main(page).getByRole("button", { name: /^Sort/ })).toBeVisible();
  await expect(
    main(page).getByRole("button", { name: /^Filter/ }),
  ).toBeVisible();
  await expect(main(page).getByRole("columnheader")).toHaveCount(0);
  await searchBox(page).fill(t);
  const row = main(page).getByText(`Uploads ${t}`).first();
  await expect(row).toBeVisible();
  await expect(
    main(page).getByText(
      `Morgan Ellis${t} · ${shown(`${YEAR}-03-15T16:12:00Z`)}`,
    ),
  ).toBeVisible();
  await shot(page, testInfo, "audit-log-phone");
  await click(row);
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText(id)).toBeVisible();
  await expect(
    sheet.getByRole("button", { name: "Filter by person" }),
  ).toBeVisible();
});

test("Confirm the audit log is drawn with each width's own layout and filter controls before the page's scripts run", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "It sets each screen width itself.");
  const t = tag();
  const reader = await makeReader(`Draw${t}`);
  await seed(
    [1, 2, 3].map((n) => ({
      at: `${YEAR}-03-1${n}T12:00:00Z`,
      actorId: reader.id,
      record: `Drawn ${t} ${n}`,
    })),
  );
  await signIn(context, reader.email);

  // What each screen has: phones get rows with Sort and Filter, tablets a table
  // with Filter and View, computers a table with the filters out in the open.
  // From and To come only with custom dates, and Apply only without scripts.
  const screens = [
    { width: 390, table: 0, rows: 3, selects: 0, sort: 1, filter: 1, view: 0 },
    { width: 820, table: 1, rows: 0, selects: 0, sort: 0, filter: 1, view: 1 },
    { width: 1280, table: 1, rows: 0, selects: 1, sort: 0, filter: 0, view: 1 },
    { width: 1536, table: 1, rows: 0, selects: 1, sort: 0, filter: 0, view: 1 },
  ];
  for (const { width, ...expected } of screens) {
    const { tab, runScripts } = await openWithoutScripts(
      context,
      `${PATH}?q=${t}`,
      width,
    );
    const button = (name: string | RegExp) =>
      main(tab).getByRole("button", { name, exact: true });
    const rows = main(tab)
      .getByRole("listitem")
      .getByRole("button")
      .filter({ hasText: `Drawn ${t}` });
    const first = expected.table
      ? rowsOf(tab, `Drawn ${t}`).first()
      : rows.first();
    const shown = async () => ({
      table: await main(tab).getByRole("table").count(),
      columns: await main(tab).getByRole("columnheader").allInnerTexts(),
      rows: await rows.count(),
      search: await main(tab)
        .getByRole("searchbox", { name: "Search changes" })
        .count(),
      selects: await Promise.all(
        ["Person", "Action", "Type", "Dates"].map((name) =>
          main(tab).getByRole("combobox", { name, exact: true }).count(),
        ),
      ),
      sort: await button("Sort").count(),
      filter: await button(/^Filter( \d+)?$/).count(),
      view: await button("View").count(),
      from: await main(tab)
        .getByLabel("From", { exact: true })
        .filter({ visible: true })
        .count(),
      to: await main(tab)
        .getByLabel("To", { exact: true })
        .filter({ visible: true })
        .count(),
      apply: await button("Apply").count(),
    });

    // The page's content arrives after its frame.
    await expect(
      main(tab).getByRole("searchbox", { name: "Search changes" }),
    ).toBeVisible();
    const drawn = await shown();
    expect(drawn, `first drawing at ${width}`).toMatchObject({
      ...expected,
      search: 1,
      selects: Array(4).fill(expected.selects),
      from: 0,
      to: 0,
      apply: 0,
    });
    const drawnAt = await topOf(first);

    runScripts();
    await expectHydrated(
      main(tab).getByRole("searchbox", { name: "Search changes" }),
    );
    await expect
      .poll(shown, { message: `loaded page at ${width}` })
      .toEqual(drawn);
    expect(Math.abs((await topOf(first)) - drawnAt)).toBeLessThanOrEqual(1);
    await tab.close();
  }
});

test("Confirm without JavaScript the audit log on a computer still has From, To and Apply", async ({
  browser,
  baseURL,
  page,
}) => {
  test.skip(isPhone(page), "It's about the computer's filters.");
  const reader = await makeReader(`Plain${tag()}`);
  const plain = await withoutJavaScript(browser, baseURL, {
    width: 1280,
    height: 844,
  });
  await signIn(plain.context, reader.email);
  await plain.page.goto(PATH);

  // Without a script the page's content lands after <main>, not inside it.
  for (const name of ["From", "To"])
    await expect(plain.page.getByLabel(name, { exact: true })).toBeVisible();
  await expect(
    plain.page.getByRole("button", { name: "Apply", exact: true }),
  ).toBeVisible();
  await plain.context.close();
});
