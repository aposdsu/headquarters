import { randomInt } from "node:crypto";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import {
  credits,
  requirements,
  requirementTerms,
  taskAudiences,
  taskCompletions,
  tasks,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  LAST_TERM,
  makeAccountType,
  makeMember,
  tag,
  THIS_TERM,
} from "./roster-helpers";
import { lineCount, overflowOfBoxes, sidewaysScroll } from "./layout-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

// Requirement leaderboards, screens: /leaderboards, a tab per requirement, a
// table (a list on phones) of every member ranked by this term's credit, the
// Filter panel with its "PNM class" combobox and its "Group by PNM class"
// checkbox. Behind the `leaderboards` switch (leaderboards.switches-off.spec.ts).
//
// Every member is listed, and every spec shares one database, so each test
// makes its own requirement and puts credit only in it: every member who isn't
// the test's own has no credit there and shares the last rank, which makes the
// ranks of the test's members exact (1, 2, 2, 4, then everyone else at one more
// than the members with credit). Members' last names carry a tag, so rows are
// found by last name, and a test only asserts the order and ranks of its own
// rows. A test that filters or groups gives its members PNM classes of their
// own ("Spring 2501", a season and a year no other test uses), kept as written
// on the member (imported_pnm_class), so the class lists hold only its members.
//
// What the tests expect on screen (from the design): a page headed
// "Leaderboards"; underline tabs named after each requirement (behind a "More"
// menu when they don't fit); under the tabs one row per member, a table row on
// tablet and desktop and a list item on phones, whose first text is the rank,
// then the member's preferred first name and last name, their PNM class and
// their credit ("2h 30m", "0h" for none). Tablet and desktop: columns Rank,
// Member, PNM class and Credit, the last three sorted by their header buttons
// (a column header with aria-sort), Credit most first to start, Rank never
// sorting. A "Filter" button (named "Filter 1" while one filter is on) opens a
// panel: a popover on desktop, a sheet titled "Filter the leaderboard" on
// phones with a "Show 18 members" button that closes it. In it a "PNM class"
// combobox lists each class as an option, and a "Group by PNM class"
// checkbox. A chosen class shows a chip, a button named "Remove filter: PNM
// class Fall 2501". Grouped, each class is one row (columns Rank, PNM class,
// Members, Average, Total on desktop; "Average 2h 40m · 3 members" and the
// total on phones) and pressing a row opens that class's list.

needsDatabase();

const MAIN = (page: Page) => page.getByRole("main");

type Who = {
  first: string;
  last: string;
  preferred?: string;
  /** Credit this term, in minutes. */
  minutes?: number;
  /** Credit in the previous term, in minutes (which must not count). */
  lastTermMinutes?: number;
  /** The PNM class kept on the member as written. */
  pnmClass?: string;
};

/**
 * A season and a year no other test uses, so a class holds only this test's
 * members. Members stay in the database for the whole run, so the year is drawn
 * from a wide range and drawn again while any member already has a class in
 * the three years used here (the classes are this year, the next and the one
 * after).
 */
async function classes() {
  const db = getDb();
  for (;;) {
    const year = randomInt(2100, 9998);
    const { rows } = await db.$client.query(
      "select 1 from members where imported_pnm_class like any ($1::text[]) limit 1",
      [[year, year + 1, year + 2].map((y) => `% ${y}`)],
    );
    if (rows.length === 0) {
      return {
        older: `Spring ${year}`,
        middle: `Spring ${year + 1}`,
        newer: `Spring ${year + 2}`,
        fall: `Fall ${year}`,
      };
    }
  }
}

/**
 * A requirement for this term (and last term), the members with their credit,
 * and a member to sign in as. Every member is of one account type this term.
 */
async function setUp(people: Who[]) {
  const t = tag();
  const db = getDb();
  const type = await makeAccountType(`Board type ${t}`);
  const viewer = await makeMember({
    firstName: "Vic",
    lastName: `Viewer${t}`,
    signIn: true,
    typeId: type.id,
  });
  const name = `Board ${t}`;
  const [r] = await db
    .insert(requirements)
    .values({ name, color: "green", kind: "hours" })
    .returning({ id: requirements.id });
  await db.insert(requirementTerms).values([
    { requirementId: r!.id, termId: THIS_TERM },
    { requirementId: r!.id, termId: LAST_TERM },
  ]);
  for (const p of people) {
    const m = await makeMember({
      firstName: p.first,
      lastName: `${p.last}${t}`,
      preferredFirstName: p.preferred,
      typeId: type.id,
    });
    if (p.pnmClass) {
      await db.$client.query(
        "update members set imported_pnm_class = $2 where id = $1",
        [m.id, p.pnmClass],
      );
    }
    if (p.minutes !== undefined) {
      await db.insert(credits).values({
        requirementId: r!.id,
        termId: THIS_TERM,
        memberId: m.id,
        amount: p.minutes,
      });
    }
    if (p.lastTermMinutes) {
      await db.insert(credits).values({
        requirementId: r!.id,
        termId: LAST_TERM,
        memberId: m.id,
        amount: p.lastTermMinutes,
      });
    }
  }
  /** The tag-carrying last name, to find a member's row by. */
  const last = (short: string) => `${short}${t}`;
  return { t, name, viewer, last, typeId: type.id };
}

/** Opens a requirement's board, through "More" when the tab row has pushed its tab there. */
async function openBoard(page: Page, requirement: string, lastName: string) {
  await page.goto("/leaderboards");
  await expect(
    page.getByRole("heading", { name: /^Leaderboards/ }),
  ).toBeVisible();
  const tab = page.getByRole("tab", { name: requirement, exact: true });
  const more = page.getByRole("tab", { name: /^More/ });
  await expect(tab.or(more).first()).toBeVisible();
  if (await tab.isVisible()) {
    await click(tab);
  } else {
    await click(more);
    await click(page.getByRole("menuitem", { name: requirement, exact: true }));
  }
  await expect(row(page, lastName)).toBeVisible();
}

/** Every member's entry: a table row on tablet and desktop, a list item on phones. */
const entries = (page: Page) =>
  MAIN(page).getByRole("row").or(MAIN(page).getByRole("listitem"));

const row = (page: Page, text: string | RegExp): Locator =>
  entries(page).filter({ hasText: text }).first();

/** The rank at the start of an entry's text. */
async function rankOf(entry: Locator) {
  const text = await entry.innerText();
  const found = /^\s*(\d+)/.exec(text);
  expect(found, `a rank at the start of "${text}"`).not.toBeNull();
  return Number(found![1]);
}

/** The order the entries holding these texts come in, top to bottom. */
async function orderOf(page: Page, texts: string[]) {
  const all = await entries(page).allInnerTexts();
  const at = texts.map((text) =>
    all.findIndex((entry) => entry.includes(text)),
  );
  for (const [i, index] of at.entries()) {
    expect(index, `a row for ${texts[i]}`).toBeGreaterThanOrEqual(0);
  }
  return [...texts].sort(
    (a, b) => at[texts.indexOf(a)]! - at[texts.indexOf(b)]!,
  );
}

const filterButton = (page: Page) =>
  MAIN(page).getByRole("button", { name: /^Filter/ });

async function openFilter(page: Page) {
  await click(filterButton(page));
  await expect(
    page.getByRole("combobox", { name: "PNM class", exact: true }),
  ).toBeVisible();
}

/** Closes the filter panel: the sheet's "Show N members" on phones, Escape elsewhere. */
async function closeFilter(page: Page) {
  if (isPhone(page)) {
    await click(
      page.getByRole("button", { name: /^Show \d+ (members?|classes|class)$/ }),
    );
    await expect(
      page.getByRole("dialog", { name: "Filter the leaderboard" }),
    ).toHaveCount(0);
  } else {
    await page.keyboard.press("Escape");
  }
}

async function pickClass(page: Page, pnmClass: string) {
  const field = page.getByRole("combobox", { name: "PNM class", exact: true });
  await click(field);
  await click(
    page.getByRole("option", { name: new RegExp(`^${pnmClass}\\b`) }).first(),
  );
}

const chip = (page: Page, pnmClass: string) =>
  page.getByRole("button", { name: new RegExp(`PNM class ${pnmClass}`) });

test("Confirm a leaderboard ranks members by this term's credit and shows each by preferred first name", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUp([
    { first: "Robert", preferred: "Bobby", last: "Rankone", minutes: 180 },
    // Ten hours last term must not count: this term they have one hour.
    { first: "Yara", last: "Ranktwo", minutes: 60, lastTermMinutes: 600 },
  ]);
  await signIn(context, s.viewer.email);
  await openBoard(page, s.name, s.last("Rankone"));

  const one = row(page, s.last("Rankone"));
  const two = row(page, s.last("Ranktwo"));
  await expect(one).toContainText("Bobby");
  await expect(one).not.toContainText("Robert");
  await expect(one).toContainText("3h");
  await expect(two).toContainText("Yara");
  await expect(two).toContainText("1h");
  await expect(two).not.toContainText("11h");
  expect(await rankOf(one)).toBe(1);
  expect(await rankOf(two)).toBe(2);
  expect(await orderOf(page, [s.last("Ranktwo"), s.last("Rankone")])).toEqual([
    s.last("Rankone"),
    s.last("Ranktwo"),
  ]);
  await shot(page, testInfo, "leaderboard-ranked-by-this-terms-credit");
});

test("Confirm members with the same credit share a rank and the next rank skips", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUp([
    { first: "Alma", last: "Tiea", minutes: 150 },
    { first: "Bruno", last: "Tieb", minutes: 90 },
    { first: "Cleo", last: "Tiec", minutes: 90 },
    { first: "Dara", last: "Tied", minutes: 30 },
  ]);
  await signIn(context, s.viewer.email);
  await openBoard(page, s.name, s.last("Tiea"));

  const ranks = await Promise.all(
    ["Tiea", "Tieb", "Tiec", "Tied"].map((n) => rankOf(row(page, s.last(n)))),
  );
  expect(ranks).toEqual([1, 2, 2, 4]);
  await shot(page, testInfo, "leaderboard-ties-share-a-rank");
});

test("Confirm members with no credit this term are listed last, sharing one rank, in name order", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUp([
    { first: "Alma", last: "Gota", minutes: 150 },
    { first: "Bruno", last: "Gotb", minutes: 60 },
    // Credit only from last term is no credit this term.
    { first: "Abel", last: "Nonea", lastTermMinutes: 300 },
    { first: "Zane", last: "Noneb" },
  ]);
  await signIn(context, s.viewer.email);
  await openBoard(page, s.name, s.last("Noneb"));

  // Two members have credit, so everyone else shares rank 3, with "0h".
  const everyone = await entries(page).allInnerTexts();
  const ranked = everyone
    .map((text) => /^\s*(\d+)/.exec(text))
    .filter((found) => found !== null)
    .map((found) => Number(found![1]));
  expect(ranked.slice(0, 2)).toEqual([1, 2]);
  expect(ranked.length).toBeGreaterThan(4);
  expect(new Set(ranked.slice(2))).toEqual(new Set([3]));
  for (const n of ["Nonea", "Noneb"]) {
    const entry = row(page, s.last(n));
    expect(await rankOf(entry)).toBe(3);
    await expect(entry).toContainText("0h");
  }
  // The viewer has none either: nobody is left off.
  await expect(row(page, s.last("Viewer"))).toBeVisible();
  expect(
    await orderOf(page, [s.last("Noneb"), s.last("Nonea"), s.last("Gotb")]),
  ).toEqual([s.last("Gotb"), s.last("Nonea"), s.last("Noneb")]);
  await shot(page, testInfo, "leaderboard-lists-members-with-no-credit");
});

test("Confirm picking a PNM class in the filter panel shows only that class ranked among themselves, with a chip that removes it", async ({
  context,
  page,
}, testInfo) => {
  const c = await classes();
  const s = await setUp([
    // The best credit overall is in the other class, so this class's top
    // member is 2nd on the whole board and 1st among their own.
    { first: "Rhea", last: "Other", minutes: 300, pnmClass: c.older },
    { first: "Pia", last: "Inone", minutes: 60, pnmClass: c.fall },
    { first: "Quin", last: "Intwo", minutes: 30, pnmClass: c.fall },
    { first: "Tess", last: "Inthree", pnmClass: c.fall },
  ]);
  await signIn(context, s.viewer.email);
  await openBoard(page, s.name, s.last("Other"));
  expect(await rankOf(row(page, s.last("Inone")))).toBe(2);

  await openFilter(page);
  await pickClass(page, c.fall);
  await closeFilter(page);

  await expect(chip(page, c.fall)).toBeVisible();
  await expect(filterButton(page)).toHaveAccessibleName(/^Filter 1/);
  await expect(row(page, s.last("Inone"))).toBeVisible();
  await expect(entries(page).filter({ hasText: s.last("Other") })).toHaveCount(
    0,
  );
  const ranks = await Promise.all(
    ["Inone", "Intwo", "Inthree"].map((n) => rankOf(row(page, s.last(n)))),
  );
  expect(ranks).toEqual([1, 2, 3]);
  await shot(page, testInfo, "leaderboard-filtered-by-pnm-class");

  await click(chip(page, c.fall));
  await expect(chip(page, c.fall)).toHaveCount(0);
  await expect(row(page, s.last("Other"))).toBeVisible();
  expect(await rankOf(row(page, s.last("Inone")))).toBe(2);
});

test("Confirm the table's Member, PNM class and Credit headers sort it, a second press reverses it, and Rank never changes", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones have no headers: they list in rank order.");
  const c = await classes();
  const s = await setUp([
    { first: "Aaron", last: "Alpha", minutes: 120, pnmClass: c.older },
    { first: "Bella", last: "Bravo", minutes: 180, pnmClass: c.newer },
    { first: "Carla", last: "Charlie", minutes: 60, pnmClass: c.middle },
  ]);
  await signIn(context, s.viewer.email);
  await openBoard(page, s.name, s.last("Alpha"));

  const [alpha, bravo, charlie] = ["Alpha", "Bravo", "Charlie"].map((n) =>
    s.last(n),
  );
  const header = (name: string) =>
    MAIN(page).getByRole("columnheader", { name: new RegExp(`^${name}`) });
  const press = (name: string) => click(header(name).getByRole("button"));
  const order = async () => orderOf(page, [alpha!, bravo!, charlie!]);
  const ranksNow = async () =>
    Promise.all([alpha!, bravo!, charlie!].map((n) => rankOf(row(page, n))));

  // Credit, most first, to start.
  await expect(header("Credit")).toHaveAttribute("aria-sort", "descending");
  expect(await order()).toEqual([bravo, alpha, charlie]);

  await press("Member");
  await expect(header("Member")).toHaveAttribute("aria-sort", "ascending");
  expect(await order()).toEqual([alpha, bravo, charlie]);
  await press("Member");
  await expect(header("Member")).toHaveAttribute("aria-sort", "descending");
  expect(await order()).toEqual([charlie, bravo, alpha]);
  // Rank says where each stands on credit, whatever the order.
  expect(await ranksNow()).toEqual([2, 1, 3]);
  await shot(page, testInfo, "leaderboard-sorted-by-member");

  // A class sorts newest first, then oldest first.
  await press("PNM class");
  await expect(header("PNM class")).toHaveAttribute("aria-sort", "descending");
  expect(await order()).toEqual([bravo, charlie, alpha]);
  await press("PNM class");
  await expect(header("PNM class")).toHaveAttribute("aria-sort", "ascending");
  expect(await order()).toEqual([alpha, charlie, bravo]);

  // Credit sorts most first, then least first.
  await press("Credit");
  await expect(header("Credit")).toHaveAttribute("aria-sort", "descending");
  expect(await order()).toEqual([bravo, alpha, charlie]);
  await press("Credit");
  await expect(header("Credit")).toHaveAttribute("aria-sort", "ascending");
  expect(await order()).toEqual([charlie, alpha, bravo]);
  expect(await ranksNow()).toEqual([2, 1, 3]);

  // Rank is a heading only: nothing to press, and it states standing.
  await expect(header("Rank")).toBeVisible();
  await expect(header("Rank").getByRole("button")).toHaveCount(0);
});

test("Confirm phones list members in rank order with no sortable headers", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Desktop sorts by its headers, tested above.");
  const s = await setUp([
    { first: "Aaron", last: "Alpha", minutes: 120 },
    { first: "Bella", last: "Bravo", minutes: 180 },
    { first: "Carla", last: "Charlie", minutes: 60 },
  ]);
  await signIn(context, s.viewer.email);
  await openBoard(page, s.name, s.last("Alpha"));

  await expect(MAIN(page).getByRole("columnheader")).toHaveCount(0);
  expect(
    await orderOf(page, [s.last("Alpha"), s.last("Bravo"), s.last("Charlie")]),
  ).toEqual([s.last("Bravo"), s.last("Alpha"), s.last("Charlie")]);
  await shot(page, testInfo, "leaderboard-phone-rank-order");
});

test("Confirm Group by PNM class makes each class one row ranked by its members' average, with its total and member count, and disables the PNM class field", async ({
  context,
  page,
}, testInfo) => {
  const c = await classes();
  // The first class: 8h among three members (average 2h 40m). The second:
  // 2h among two (average 1h), though its members have more credit each than
  // the first class's third member.
  const s = await setUp([
    { first: "Ann", last: "Gone", minutes: 360, pnmClass: c.fall },
    { first: "Ben", last: "Gtwo", minutes: 120, pnmClass: c.fall },
    { first: "Cy", last: "Gthree", pnmClass: c.fall },
    { first: "Di", last: "Gfour", minutes: 60, pnmClass: c.older },
    { first: "Ed", last: "Gfive", minutes: 60, pnmClass: c.older },
  ]);
  await signIn(context, s.viewer.email);
  await openBoard(page, s.name, s.last("Gone"));

  await openFilter(page);
  await click(page.getByRole("checkbox", { name: "Group by PNM class" }));
  await expect(
    page.getByRole("combobox", { name: "PNM class", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByText("Grouped by PNM class shows every class."),
  ).toBeVisible();
  await closeFilter(page);

  const first = row(page, c.fall);
  const second = row(page, c.older);
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  // One row per class: no member rows any more.
  await expect(entries(page).filter({ hasText: s.last("Gone") })).toHaveCount(
    0,
  );
  expect(await rankOf(first)).toBe(1);
  expect(await rankOf(second)).toBe(2);
  expect(await orderOf(page, [c.older, c.fall])).toEqual([c.fall, c.older]);
  await expect(first).toContainText("2h 40m");
  await expect(first).toContainText("8h");
  await expect(second).toContainText("1h");
  await expect(second).toContainText("2h");
  if (isPhone(page)) {
    await expect(first).toContainText("3 members");
    await expect(second).toContainText("2 members");
  } else {
    for (const name of ["Rank", "PNM class", "Members", "Average", "Total"]) {
      await expect(
        MAIN(page).getByRole("columnheader", { name: new RegExp(`^${name}`) }),
      ).toBeVisible();
    }
    expect(await first.innerText()).toMatch(/(^|\s)3(\s|$)/);
    expect(await second.innerText()).toMatch(/(^|\s)2(\s|$)/);
  }
  await shot(page, testInfo, "leaderboard-grouped-by-pnm-class");

  // A class's row opens that class's list: the class filter on, grouping off.
  await click(first.getByText(c.fall).first());
  await expect(chip(page, c.fall)).toBeVisible();
  await expect(row(page, s.last("Gone"))).toBeVisible();
  await expect(entries(page).filter({ hasText: s.last("Gfour") })).toHaveCount(
    0,
  );
  expect(await rankOf(row(page, s.last("Gone")))).toBe(1);
  expect(await rankOf(row(page, s.last("Gtwo")))).toBe(2);
  expect(await rankOf(row(page, s.last("Gthree")))).toBe(3);
});

test("Confirm the leaderboard has no Who select", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUp([{ first: "Alma", last: "Solo", minutes: 60 }]);
  await signIn(context, s.viewer.email);
  await openBoard(page, s.name, s.last("Solo"));

  await expect(page.getByRole("combobox", { name: /\bWho\b/i })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Who\b/ })).toHaveCount(0);
  await expect(MAIN(page).getByText("Who", { exact: true })).toHaveCount(0);
  await expect(MAIN(page).getByLabel(/^Who\b/)).toHaveCount(0);
  // Narrowing is the Filter button's job.
  await expect(filterButton(page)).toBeVisible();
  await shot(page, testInfo, "leaderboard-has-no-who-select");
});

/** A requirement of hours for this term. */
async function hoursRequirement(name: string) {
  const db = getDb();
  const [r] = await db
    .insert(requirements)
    .values({ name, color: "green", kind: "hours" })
    .returning({ id: requirements.id });
  await db
    .insert(requirementTerms)
    .values({ requirementId: r!.id, termId: THIS_TERM });
  return r!.id;
}

test("Confirm a tablet's leaderboard fits the screen with more requirement tabs than one row holds and a very long name", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own width");
  const t = tag();
  const db = getDb();
  const type = await makeAccountType(`Board type ${t}`);
  const viewer = await makeMember({
    firstName: "Vic",
    lastName: `Viewer${t}`,
    signIn: true,
    typeId: type.id,
  });
  // The tag is its own word, so it never widens the name's longest one.
  const last = `Vanderbilt-Featherstonehaugh ${t}`;
  const long = await makeMember({
    firstName: "Anastasia-Gabrielle",
    lastName: last,
    typeId: type.id,
  });
  await db.$client.query(
    "update members set imported_pnm_class = $2 where id = $1",
    [long.id, (await classes()).fall],
  );
  const name = `Hrs ${t.slice(0, 4)}`;
  const requirementId = await hoursRequirement(name);
  await db.insert(credits).values({
    requirementId,
    termId: THIS_TERM,
    memberId: long.id,
    amount: 16 * 60 + 45,
  });
  await signIn(context, viewer.email);
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto("/leaderboards");

  // Add tabs one at a time until their row just outgrows the page: either it
  // collapses into "More", or the tabs together are wider than the space right
  // of the rail.
  const tabs = MAIN(page).getByRole("tab");
  const more = page.getByRole("tab", { name: /^More/ });
  const outgrown = async () => {
    await expect(tabs.first()).toBeVisible();
    if (await more.isVisible()) return true;
    let sum = 0;
    for (const tab of await tabs.all()) {
      sum += (await tab.boundingBox())?.width ?? 0;
    }
    return sum > 768 - 96 - 32;
  };
  for (let n = 1; !(await outgrown()); n++) {
    expect(n, "tabs added without filling the row").toBeLessThan(20);
    await hoursRequirement(`Hrs ${n} ${t.slice(0, 4)}`);
    await page.reload();
  }
  await openBoard(page, name, last);

  expect
    .soft(await sidewaysScroll(page), "the page scrolls sideways")
    .toBeLessThanOrEqual(0);
  expect
    .soft(
      await overflowOfBoxes(MAIN(page).getByRole("table")),
      "the table is wider than its box",
    )
    .toBeLessThanOrEqual(0);
  const credit = row(page, last).getByRole("cell", {
    name: "16h 45m",
    exact: true,
  });
  expect.soft(await lineCount(credit), "lines of the credit").toBe(1);
  // A long name wraps: all of it shows, none cut to an ellipsis.
  const cut = await row(page, last).evaluate(
    (el) =>
      [...el.querySelectorAll("*")].filter(
        (part) =>
          getComputedStyle(part).textOverflow === "ellipsis" &&
          part.scrollWidth > part.clientWidth,
      ).length,
  );
  expect.soft(cut, "parts of the row cut short").toBe(0);
  await shot(page, testInfo, "tablet-leaderboard-long-name");
});

/** A board long enough to scroll well down, with its viewer signed in. */
async function longBoard(page: Page, context: BrowserContext) {
  // Its own members, so the board is long whatever else has run.
  const s = await setUp([
    { first: "Alma", last: "Sticky", minutes: 60 },
    ...Array.from({ length: 49 }, (_, i) => ({
      first: "Cleo",
      last: `Filler${i}x`,
    })),
  ]);
  await signIn(context, s.viewer.email);
  await openBoard(page, s.name, s.last("Sticky"));
  await expect
    .poll(() => entries(page).count(), { message: "a long board" })
    .toBeGreaterThan(40);
  return s;
}

const tabRow = (page: Page) => MAIN(page).getByRole("tablist").first();

async function scrollWellDown(page: Page) {
  await page.evaluate(() => window.scrollTo(0, 1200));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(1200);
}

/** Where the app bar ends, or the window's top once it has scrolled away. */
const appBarBottom = (page: Page) =>
  page.evaluate(() => {
    const bar = document.querySelector("[data-app-bar]");
    return Math.max(0, bar?.getBoundingClientRect().bottom ?? 0);
  });

/**
 * The places, from `top` down to the tab row's end and across the board, where
 * something other than the row's own painted strip is on top or shows through.
 */
const showingThrough = (
  page: Page,
  top: number,
  across: { x: number; width: number },
) =>
  tabRow(page).evaluate(
    (tabs, { top, left, width }) => {
      let strip: Element | null = tabs;
      while (strip && getComputedStyle(strip).position !== "sticky")
        strip = strip.parentElement;
      if (!strip) return ["the tab row doesn't stick"];
      const painted = (hit: Element) => {
        for (let at: Element | null = hit; at; at = at.parentElement) {
          const color = getComputedStyle(at).backgroundColor;
          const clear = color === "transparent" || /[,/] ?0\)$/.test(color);
          if (!clear) return true;
          if (at === strip) break;
        }
        return false;
      };
      const bottom = tabs.getBoundingClientRect().bottom;
      const wrong: string[] = [];
      for (const y of [top + 1, (top + bottom) / 2, bottom - 3]) {
        for (let i = 0; i <= 8; i++) {
          const x = left + 1 + ((width - 2) * i) / 8;
          const hit = document.elementFromPoint(x, y);
          if (!hit || !strip.contains(hit) || !painted(hit))
            wrong.push(`${Math.round(x)},${Math.round(y)}`);
        }
      }
      return wrong;
    },
    { top, left: across.x, width: across.width },
  );

/** The tab row is in view from `under` down, with nothing over or through it. */
async function expectTabsStuck(page: Page, under: number) {
  const tabs = (await tabRow(page).boundingBox())!;
  expect
    .soft(tabs.y, "the tab row is below what's pinned above it")
    .toBeGreaterThanOrEqual(under - 1);
  expect
    .soft(tabs.y - under, "the tab row is right under it")
    .toBeLessThanOrEqual(8);
  const across = (await entries(page).nth(1).boundingBox())!;
  expect
    .soft(await showingThrough(page, under, across), "over or through the row")
    .toEqual([]);
}

test("Confirm on a phone and a tablet the leaderboard's tabs stay under the app bar down a long board, and pressing one there switches the board", async ({
  context,
  page,
}, testInfo) => {
  if (!isPhone(page)) await page.setViewportSize({ width: 768, height: 900 });
  await longBoard(page, context);
  await scrollWellDown(page);

  const bar = await appBarBottom(page);
  expect(bar, "the app bar is pinned").toBeGreaterThan(0);
  await expectTabsStuck(page, bar);
  await shot(page, testInfo, "leaderboard-tabs-stuck");

  // Many boards: the row may be scrolled sideways, or hold the rest under
  // "More". So press a tab beside the current one: the one before it, or the
  // one after when the current tab is the first.
  const tabs = tabRow(page).getByRole("tab").filter({ hasNotText: /^More/ });
  const current = await tabs.evaluateAll((all) =>
    all.findIndex((tab) => tab.getAttribute("aria-selected") === "true"),
  );
  expect(current, "a tab is current").toBeGreaterThanOrEqual(0);
  const other = tabs.nth(current > 0 ? current - 1 : 1);
  const name = (await other.innerText()).trim();
  await expect(other).toBeInViewport();
  await click(other);
  await expect(
    tabRow(page).getByRole("tab", { name, exact: true }),
  ).toHaveAttribute("aria-selected", "true");
});

test("Confirm on a phone and a tablet moving back up a leaderboard grouped by class never leaves the focused row hidden under the tabs", async ({
  context,
  page,
}) => {
  if (!isPhone(page)) await page.setViewportSize({ width: 768, height: 600 });
  else await page.setViewportSize({ width: 390, height: 600 });
  // Classes of their own, enough that grouped by class the board still scrolls.
  const year = randomInt(1000, 1600);
  const s = await setUp(
    Array.from({ length: 16 }, (_, i) => ({
      first: "Cleo",
      last: `Class${i}x`,
      minutes: 60,
      pnmClass: `Fall ${year + i}`,
    })),
  );
  await signIn(context, s.viewer.email);
  await openBoard(page, s.name, s.last("Class0x"));
  await openFilter(page);
  await click(page.getByRole("checkbox", { name: "Group by PNM class" }));
  await closeFilter(page);
  await expect(row(page, `Fall ${year}`)).toBeVisible();

  // The layout this width doesn't use is in the page too, hidden.
  const lowest = MAIN(page)
    .locator("a[href], button")
    .filter({ visible: true })
    .last();
  await lowest.focus();
  await expect(lowest).toBeFocused();
  let below = 0;
  let onTabs = false;
  for (let i = 0; i < 80 && !onTabs; i++) {
    await page.keyboard.press("Shift+Tab");
    await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
    const at = await tabRow(page).evaluate((tabs) => {
      const el = document.activeElement as HTMLElement;
      const bar = tabs.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return {
        onTabs: tabs.contains(el),
        name: el.innerText.replace(/\s+/g, " ").slice(0, 40),
        hidden:
          !tabs.contains(el) &&
          box.top < bar.bottom - 1 &&
          box.bottom > bar.top + 1,
      };
    });
    onTabs = at.onTabs;
    if (!onTabs) below++;
    expect.soft(at.hidden, `"${at.name}" is under the tabs`).toBe(false);
  }
  expect(onTabs, "focus reached the tabs").toBe(true);
  expect(below, "rows passed on the way up").toBeGreaterThanOrEqual(16);
});

test("Confirm on a desktop the leaderboard's tabs scroll away with the page", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "Sets its own width");
  await page.setViewportSize({ width: 1280, height: 900 });
  await longBoard(page, context);
  await scrollWellDown(page);

  const tabs = (await tabRow(page).boundingBox())!;
  expect(tabs.y + tabs.height).toBeLessThanOrEqual(0);
});

test("Confirm in a phone's or a tablet's window under 500px tall the leaderboard's tabs stick to the window's top", async ({
  context,
  page,
}, testInfo) => {
  await page.setViewportSize({
    width: isPhone(page) ? 390 : 768,
    height: 480,
  });
  await longBoard(page, context);
  await scrollWellDown(page);

  expect(await appBarBottom(page), "the app bar has scrolled away").toBe(0);
  await expectTabsStuck(page, 0);
  await shot(page, testInfo, "leaderboard-tabs-stuck-short-window");
});

// Task boards: a task chosen in the Filter panel's "Task" combobox shows
// everyone it is for, ranked by when they did it. Tasks are made for the
// test's own account type, so the audience is the viewer and the test's members.

type TaskSpec = {
  title: string;
  dueOn: string;
  how?: "tick" | "form" | "dues" | "transition";
  /** Member ids the task is for; the test's whole account type when absent. */
  members?: string[];
};

async function addTask(typeId: string, spec: TaskSpec) {
  const db = getDb();
  const [t] = await db
    .insert(tasks)
    .values({
      title: spec.title,
      termId: THIS_TERM,
      dueOn: spec.dueOn,
      how: spec.how ?? "tick",
    })
    .returning({ id: tasks.id });
  await db
    .insert(taskAudiences)
    .values(
      spec.members
        ? spec.members.map((memberId) => ({ taskId: t!.id, memberId }))
        : [{ taskId: t!.id, accountTypeId: typeId }],
    );
  return t!.id;
}

async function markDone(taskId: string, memberId: string, doneAt: string) {
  await getDb()
    .insert(taskCompletions)
    .values({ taskId, memberId, doneAt: new Date(doneAt) });
}

/** The viewer and five members, one task, done by four of them. */
async function taskBoard() {
  const s = await setUp([
    { first: "Alma", last: "Taska", minutes: 180 },
    { first: "Bruno", last: "Taskb" },
    { first: "Cleo", last: "Taskc" },
    { first: "Dara", last: "Taskd" },
    { first: "Zane", last: "Taske" },
  ]);
  const db = getDb();
  const { rows } = await db.$client.query(
    "select id, last_name from members where last_name like $1",
    [`%${s.t}`],
  );
  const id = (short: string) =>
    rows.find((r: { last_name: string }) => r.last_name === s.last(short)).id;
  const typeId = s.typeId;
  const title = `Sign the waiver ${s.t}`;
  const taskId = await addTask(typeId, { title, dueOn: "2026-11-20" });
  await markDone(taskId, id("Taska"), "2026-10-14T20:00:00Z");
  await markDone(taskId, id("Taskb"), "2026-10-20T20:00:00Z");
  await markDone(taskId, id("Taskc"), "2026-10-20T20:00:00Z");
  await markDone(taskId, s.viewer.id, "2026-11-02T20:00:00Z");
  return { ...s, title, taskId, typeId, id };
}

const taskField = (page: Page) =>
  page.getByRole("combobox", { name: "Task", exact: true });

async function pickTask(page: Page, title: string) {
  await click(taskField(page));
  await click(page.getByRole("option", { name: new RegExp(title) }).first());
}

const taskChip = (page: Page, title: string) =>
  page.getByRole("button", { name: new RegExp(`Task.*${title}`) });

async function openTaskBoard(
  page: Page,
  s: Awaited<ReturnType<typeof taskBoard>>,
) {
  await openBoard(page, s.name, s.last("Taska"));
  await openFilter(page);
  await pickTask(page, s.title);
  await closeFilter(page);
  await expect(taskChip(page, s.title)).toBeVisible();
}

test("Confirm the Filter panel starts with a Task combobox, placeholder No task, listing this term's tasks for several members soonest due first with their due dates", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUp([{ first: "Alma", last: "Listed", minutes: 60 }]);
  const typeId = s.typeId;
  await addTask(typeId, { title: `Later task ${s.t}`, dueOn: "2026-12-18" });
  await addTask(typeId, { title: `Sooner task ${s.t}`, dueOn: "2026-11-05" });
  await addTask(typeId, {
    title: `Dues task ${s.t}`,
    dueOn: "2026-11-06",
    how: "dues",
  });
  await addTask(typeId, {
    title: `Handover task ${s.t}`,
    dueOn: "2026-11-07",
    how: "transition",
  });
  await addTask(typeId, {
    title: `Solo task ${s.t}`,
    dueOn: "2026-11-08",
    members: [s.viewer.id],
  });
  await signIn(context, s.viewer.email);
  await openBoard(page, s.name, s.last("Listed"));
  await click(filterButton(page));

  const field = taskField(page);
  await expect(field).toBeVisible();
  await expect(field).toHaveAttribute("placeholder", "No task");
  const all = page.getByRole("combobox");
  await expect(all.first()).toHaveAccessibleName("Task");

  await click(field);
  const options = page.getByRole("option");
  await expect(options.first()).toHaveText(/^No task/);
  await expect(options.filter({ hasText: `Sooner task ${s.t}` })).toContainText(
    "Nov 5",
  );
  await expect(options.filter({ hasText: `Later task ${s.t}` })).toContainText(
    "Dec 18",
  );
  const texts = await options.allInnerTexts();
  const at = (t: string) => texts.findIndex((x) => x.includes(`${t} ${s.t}`));
  expect(at("Sooner task")).toBeGreaterThan(0);
  expect(at("Later task")).toBeGreaterThan(at("Sooner task"));
  expect(at("Dues task")).toBe(-1);
  expect(at("Handover task")).toBe(-1);
  expect(at("Solo task")).toBe(-1);
  await shot(page, testInfo, "leaderboard-task-combobox-list");
});

test("Confirm choosing a task shows everyone it is for ranked by Done on, earliest first, ties sharing a rank and members who haven't done it last sharing one rank in name order", async ({
  context,
  page,
}, testInfo) => {
  const s = await taskBoard();
  await signIn(context, s.viewer.email);
  await openTaskBoard(page, s);

  const [a, b, c, d, e] = await Promise.all(
    ["Taska", "Taskb", "Taskc", "Taskd", "Taske"].map((n) =>
      rankOf(row(page, s.last(n))),
    ),
  );
  const me = await rankOf(row(page, s.viewer.lastName));
  expect([a, b, c, me]).toEqual([1, 2, 2, 4]);
  expect(d).toBe(5);
  expect(e).toBe(5);
  await expect(row(page, s.last("Taska"))).toContainText("Oct 14");
  await expect(row(page, s.last("Taskb"))).toContainText("Oct 20");
  await expect(row(page, s.viewer.lastName)).toContainText("Nov 2");
  await expect(row(page, s.last("Taskd"))).toContainText("Not yet");
  await expect(row(page, s.last("Taske"))).toContainText("Not yet");
  expect(
    await orderOf(page, [
      s.last("Taske"),
      s.last("Taskd"),
      s.viewer.lastName,
      s.last("Taska"),
    ]),
  ).toEqual([
    s.last("Taska"),
    s.viewer.lastName,
    s.last("Taskd"),
    s.last("Taske"),
  ]);
  // The requirement's credit isn't the ranking now.
  await expect(row(page, s.last("Taska"))).not.toContainText("3h");
  await shot(page, testInfo, "leaderboard-task-board");
});

test("Confirm a task's board says You're 4th of 6 when the viewer is on it and 6 members when they are not", async ({
  context,
  page,
}, testInfo) => {
  const s = await taskBoard();
  const other = await addTask(s.typeId, {
    title: `Not mine ${s.t}`,
    dueOn: "2026-11-21",
    members: [s.id("Taska"), s.id("Taskb")],
  });
  expect(other).toBeTruthy();
  await signIn(context, s.viewer.email);
  await openTaskBoard(page, s);
  await expect(MAIN(page)).toContainText("You're 4th of 6");

  await openFilter(page);
  await pickTask(page, `Not mine ${s.t}`);
  await closeFilter(page);
  await expect(MAIN(page)).toContainText("2 members");
  await expect(MAIN(page)).not.toContainText("You're");
  await shot(page, testInfo, "leaderboard-task-board-header");
});

test("Confirm a task's board has Rank, Member, PNM class and Done on columns on desktop, Done on right-aligned and sorted earliest first, and the date on the right of each row on phones", async ({
  context,
  page,
}, testInfo) => {
  const s = await taskBoard();
  await signIn(context, s.viewer.email);
  await openTaskBoard(page, s);

  if (isPhone(page)) {
    const entry = row(page, s.last("Taska"));
    const date = entry.getByText("Oct 14", { exact: true });
    await expect(date).toBeVisible();
    const e = (await entry.boundingBox())!;
    const d = (await date.boundingBox())!;
    expect(d.x + d.width / 2).toBeGreaterThan(e.x + e.width / 2);
    await expect(page.getByRole("columnheader")).toHaveCount(0);
  } else {
    for (const name of ["Rank", "Member", "PNM class", "Done on"]) {
      await expect(
        page.getByRole("columnheader", { name: new RegExp(`^${name}`) }),
      ).toBeVisible();
    }
    await expect(
      page.getByRole("columnheader", { name: /^Credit/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("columnheader", { name: /^Done on/ }),
    ).toHaveAttribute("aria-sort", "ascending");
    const cell = row(page, s.last("Taska")).getByRole("cell").last();
    await expect(cell).toContainText("Oct 14");
    expect(await cell.evaluate((el) => getComputedStyle(el).textAlign)).toMatch(
      /right|end/,
    );
  }
  await shot(page, testInfo, "leaderboard-task-board-columns");
});

test("Confirm the Task chip names the task, the address keeps it, and removing the chip returns to the requirement tab that was current", async ({
  context,
  page,
}, testInfo) => {
  const s = await taskBoard();
  await signIn(context, s.viewer.email);
  await openTaskBoard(page, s);

  await expect(page).toHaveURL(/[?&]task=/);
  await expect(page.getByRole("tab", { selected: true })).toHaveCount(0);
  await page.reload();
  await expect(taskChip(page, s.title)).toBeVisible();
  await expect(row(page, s.last("Taska"))).toContainText("Oct 14");
  await shot(page, testInfo, "leaderboard-task-chip");

  await click(taskChip(page, s.title));
  await expect(taskChip(page, s.title)).toHaveCount(0);
  await expect(page).not.toHaveURL(/[?&]task=/);
  await expect(row(page, s.last("Taska"))).toContainText("3h");
  await expect(row(page, s.last("Taska"))).not.toContainText("Oct 14");
});

test("Confirm choosing a requirement's tab clears the chosen task", async ({
  context,
  page,
}) => {
  const s = await taskBoard();
  await signIn(context, s.viewer.email);
  await openTaskBoard(page, s);

  const tab = page.getByRole("tab", { name: s.name, exact: true });
  const more = page.getByRole("tab", { name: /^More/ });
  if (await tab.isVisible()) {
    await click(tab);
  } else {
    await click(more);
    await click(page.getByRole("menuitem", { name: s.name, exact: true }));
  }
  await expect(taskChip(page, s.title)).toHaveCount(0);
  await expect(page).not.toHaveURL(/[?&]task=/);
  await expect(row(page, s.last("Taska"))).toContainText("3h");
});

test("Confirm Group by PNM class is disabled with a hint while a task is chosen", async ({
  context,
  page,
}) => {
  const s = await taskBoard();
  await signIn(context, s.viewer.email);
  await openTaskBoard(page, s);

  await click(filterButton(page));
  await expect(
    page.getByRole("checkbox", { name: "Group by PNM class" }),
  ).toBeDisabled();
  await expect(
    page.getByText("Grouping compares requirement credit, not tasks."),
  ).toBeVisible();
});

test("Confirm the board's visible title is You're 5th of 84 style without the requirement's name, which stays in the box's accessible name", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUp([
    { first: "Alma", last: "Titlea", minutes: 180 },
    { first: "Bruno", last: "Titleb", minutes: 60 },
  ]);
  await signIn(context, s.viewer.email);
  await openBoard(page, s.name, s.last("Titlea"));

  const box = page
    .getByLabel(s.name)
    .filter({ hasText: /You're/ })
    .first();
  await expect(box).toBeVisible();
  await expect(box).toContainText(/You're \d+(st|nd|rd|th) of \d+/);
  await expect(box).not.toContainText(s.name);
  await expect(MAIN(page).getByRole("heading", { name: s.name })).toHaveCount(
    0,
  );
  await shot(page, testInfo, "leaderboard-box-title-without-requirement-name");
});

test("Confirm the box's header holds the count beside the Filter: You're 5th of N when the viewer is on the board, N members when a PNM class filter hides them, and N PNM classes when grouped", async ({
  context,
  page,
}, testInfo) => {
  const c = await classes();
  const s = await setUp([
    { first: "Ann", last: "Hdra", minutes: 300, pnmClass: c.fall },
    { first: "Ben", last: "Hdrb", minutes: 60, pnmClass: c.fall },
    { first: "Cy", last: "Hdrc", pnmClass: c.fall },
    { first: "Di", last: "Hdrd", minutes: 120, pnmClass: c.older },
  ]);
  await signIn(context, s.viewer.email);
  await openBoard(page, s.name, s.last("Hdra"));

  // The header is the Filter button's own row: the count sits in it.
  const header = filterButton(page).locator("xpath=..");
  await expect(header).toContainText(/You're \d+(st|nd|rd|th) of \d+/);
  await shot(page, testInfo, "leaderboard-header-count-on-board");

  // The viewer has no class, so a class filter leaves them off the board.
  await openFilter(page);
  await pickClass(page, c.fall);
  await closeFilter(page);
  await expect(chip(page, c.fall)).toBeVisible();
  await expect(header).toContainText("3 members");
  await expect(header).not.toContainText("You're");
  await shot(page, testInfo, "leaderboard-header-count-filtered");

  await click(chip(page, c.fall));
  await expect(chip(page, c.fall)).toHaveCount(0);
  await expect(header).toContainText(/You're \d+(st|nd|rd|th) of \d+/);

  await openFilter(page);
  await click(page.getByRole("checkbox", { name: "Group by PNM class" }));
  await closeFilter(page);
  await expect(header).toContainText(/\d+ PNM classes/);
  await expect(header).not.toContainText("You're");
  await shot(page, testInfo, "leaderboard-header-count-grouped");
});
