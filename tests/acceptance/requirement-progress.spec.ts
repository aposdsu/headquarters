import { readFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  credits,
  eventCredits,
  events,
  eventSignUps,
  requirementOverrides,
  requirementParts,
  requirements,
  requirementTargets,
  requirementTerms,
  terms,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect, checkAccessibility } from "../support/test";
import { clickReady } from "./events-calendar-helpers";
import { grantOnly } from "./invitations-helpers";
import { THIS_TERM, makeAccountType, makeMember, tag } from "./roster-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";

// The officer's progress table, screen: the "Progress" tab of a requirement's
// page (/requirements/{id}), the first tab and the one a page opens on. The
// rules behind it (who owes it, behind, one read for the whole requirement)
// are in requirement-progress.test.ts.
//
// Every test makes its own requirement, account types and members with unique
// names, so the table holds only that test's people. The clock can't be pinned
// here, so the amounts read the same on any day of the term: 1h or 2h of 100h
// is always behind, enough credit is always met, and "needed by now" is never
// asserted (the exact pace rules are in the Vitest file).
//
// What the tests expect on screen (from the design):
// - the tab "Progress" with a counter of members who owe it ("Progress 3"),
//   selected by default;
// - a "Totals" box beside the table with Members, Behind, On pace and Met rows
//   (a small "N of M members" line shows only while a search or filter is on);
// - a "Search members" field and two selects, "Pace" (Everyone, Behind, On
//   pace, Met, Can't meet) and "Account type" (the design's second select is
//   misspelled "Statusype"; it sits beside Pace and filters by account type,
//   so it is read as "Account type", with "Everyone" and then each type).
//   On phones a "Filter" button opens a panel holding the same two; choosing
//   in it applies at once and Escape closes it;
// - a real table with column headers Member, Progress, Required, Needed by
//   now and Pace at desktop (the status sits under the member's name, as on
//   tablets, with no Status column while the totals show (hiding the totals
//   adds a Status column at desktop); some columns are folded into other cells
//   on phones and tablets, so only Member, Progress and Required are
//   asserted); a member's
//   row holds a link named by their name, the progress figure ("1h"), the
//   required amount ("100h") and the Pace label ("Behind", "Met"); an adjusted
//   member's Required cell also says "Adjusted";
// - sortable headers Member and Progress only (no Status sort), announced with aria-sort;
//   the table starts on Progress, least done first;
// - empty states "No one owes <name> this term." and "Nothing matches these
//   filters." with a "Clear filters" button.

needsDatabase();

const MAIN = (page: Page) => page.getByRole("main");

type Person = { id: string; email: string; lastName: string };

/** A requirement owing 100h to one account type, with members and credit. */
async function setUp(
  people: {
    minutes: number;
    override?: { amount: number; reason: string };
    type?: "a" | "b" | "none";
  }[],
) {
  const db = getDb();
  const t = tag();
  const typeA = await makeAccountType(`Alpha ${t}`);
  const typeB = await makeAccountType(`Beta ${t}`);
  const name = `Progress table ${t}`;
  const [r] = await db
    .insert(requirements)
    .values({ name, color: "green", kind: "hours" })
    .returning({ id: requirements.id });
  await db
    .insert(requirementTerms)
    .values({ requirementId: r!.id, termId: THIS_TERM });
  for (const type of [typeA, typeB]) {
    await db.insert(requirementTargets).values({
      requirementId: r!.id,
      termId: THIS_TERM,
      accountTypeId: type.id,
      amount: 6000,
    });
  }
  const members: Person[] = [];
  for (const [i, p] of people.entries()) {
    const type = p.type === "b" ? typeB : p.type === "none" ? null : typeA;
    const m = await makeMember({
      lastName: `Row${t}${String.fromCharCode(97 + i)}`,
      typeId: type?.id,
    });
    if (p.override) {
      await db.insert(requirementOverrides).values({
        requirementId: r!.id,
        termId: THIS_TERM,
        memberId: m.id,
        amount: p.override.amount,
        reason: p.override.reason,
      });
    }
    if (p.minutes) {
      await db.insert(credits).values({
        requirementId: r!.id,
        termId: THIS_TERM,
        memberId: m.id,
        amount: p.minutes,
      });
    }
    members.push(m);
  }
  return { name, id: r!.id, members, typeA, typeB, t };
}

const rowOf = (page: Page, member: Person): Locator =>
  MAIN(page).getByRole("row").filter({ hasText: member.lastName });

/** Member last names in the order the table lists them. */
async function order(page: Page, members: Person[]) {
  const names = await MAIN(page)
    .getByRole("row")
    .evaluateAll((rows) => rows.map((r) => r.textContent ?? ""));
  return names
    .map((text) => members.findIndex((m) => text.includes(m.lastName)))
    .filter((i) => i >= 0);
}

async function openProgress(page: Page, id: string) {
  await page.goto(`/requirements/${id}`);
  await expect(page.getByRole("tab", { name: /^Progress/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(MAIN(page).getByRole("table")).toBeVisible();
}

/** Sets one of the two filters, through the Filter panel on phones. */
async function filterBy(
  page: Page,
  label: "Pace" | "Account type",
  to: string,
) {
  let scope: Page | Locator = page;
  if (isPhone(page)) {
    await click(page.getByRole("button", { name: "Filter" }));
    scope = page.getByRole("dialog");
  }
  const field = scope.getByRole("combobox", { name: label });
  if (await field.evaluate((el) => el.tagName === "SELECT")) {
    await field.selectOption({ label: to });
  } else {
    await click(field);
    await click(scope.getByRole("option", { name: to, exact: true }));
  }
  if (isPhone(page)) await page.keyboard.press("Escape");
}

const totalsBox = (page: Page) =>
  page.getByRole("complementary", { name: "Totals" });

const header = (page: Page, name: string) =>
  MAIN(page).getByRole("columnheader", { name, exact: true });

// Both: the totals box sits beside the table on desktop and under it on a phone.
test(
  "Confirm an officer opening a requirement sees each member who owes it with progress, the required amount and the Behind mark, and a summary",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const reason = `Family emergency ${tag()}`;
    const s = await setUp([
      { minutes: 60 }, // 1h of 100h: behind
      { minutes: 6000 }, // all of it: met
      { minutes: 120, override: { amount: 60, reason } }, // 2h of an adjusted 1h: met
      { minutes: 0, type: "none" }, // owes nothing
    ]);
    const [behind, met, adjusted, nobody] = s.members as [
      Person,
      Person,
      Person,
      Person,
    ];
    await signIn(context, SEEDED.exec);
    await openProgress(page, s.id);

    await expect(page.getByRole("tab", { name: /^Progress/ })).toContainText(
      "3",
    );
    const totals = totalsBox(page);
    await expect(totals).toContainText(/Members\s*3/);
    await expect(totals).toContainText(/Behind\s*1/);
    await expect(totals).toContainText(/On pace\s*0/);
    await expect(totals).toContainText(/Met\s*2/);
    await expect(rowOf(page, nobody)).toHaveCount(0);

    const first = rowOf(page, behind);
    await expect(
      first.getByRole("link", { name: behind.lastName }),
    ).toBeVisible();
    await expect(first).toContainText("1h");
    await expect(first).toContainText("100h");
    await expect(first).toContainText("Behind");
    await expect(first).not.toContainText("Adjusted");

    await expect(rowOf(page, met)).toContainText("100h");
    await expect(rowOf(page, met)).toContainText("Met");
    await expect(rowOf(page, met)).not.toContainText("Behind");

    await expect(rowOf(page, adjusted)).toContainText("Adjusted");
    await expect(rowOf(page, adjusted)).toContainText("2h");
    // The reason for an adjustment is never on this screen.
    await expect(page.getByText(reason)).toHaveCount(0);
    await shot(page, testInfo, "requirement-progress-table");
  },
);

test(
  "Confirm the table starts on least done first and sorts the other way by Progress",
  { tag: "@desktop" },
  async ({ context, page }) => {
    const s = await setUp([
      { minutes: 6000 },
      { minutes: 120 },
      { minutes: 60 },
    ]);
    const [done, some, little] = s.members as [Person, Person, Person];
    await signIn(context, SEEDED.exec);
    await openProgress(page, s.id);

    expect(await order(page, s.members)).toEqual([2, 1, 0]);
    await expect(header(page, "Progress")).toHaveAttribute(
      "aria-sort",
      "ascending",
    );

    await click(header(page, "Progress").getByRole("button"));
    await expect(header(page, "Progress")).toHaveAttribute(
      "aria-sort",
      "descending",
    );
    expect(await order(page, s.members)).toEqual([0, 1, 2]);

    await click(header(page, "Member").getByRole("button"));
    await expect(header(page, "Member")).toHaveAttribute(
      "aria-sort",
      /ascending|descending/,
    );
    const byName = await order(page, s.members);
    expect([...byName].sort()).toEqual([0, 1, 2]);
    expect([done, some, little]).toHaveLength(3);
  },
);

test(
  "Confirm filtering to members who are behind, by account type or by name updates the table, and Clear filters brings everyone back",
  { tag: "@desktop" },
  async ({ context, page }, testInfo) => {
    const s = await setUp([
      { minutes: 60, type: "a" },
      { minutes: 6000, type: "a" },
      { minutes: 120, type: "b" },
    ]);
    const [alphaBehind, alphaMet, betaBehind] = s.members as [
      Person,
      Person,
      Person,
    ];
    await signIn(context, SEEDED.exec);
    await openProgress(page, s.id);

    await filterBy(page, "Pace", "Behind");
    await expect(rowOf(page, alphaBehind)).toBeVisible();
    await expect(rowOf(page, betaBehind)).toBeVisible();
    await expect(rowOf(page, alphaMet)).toHaveCount(0);
    await shot(page, testInfo, "requirement-progress-behind");

    await filterBy(page, "Account type", s.typeB.name);
    await expect(rowOf(page, betaBehind)).toBeVisible();
    await expect(rowOf(page, alphaBehind)).toHaveCount(0);

    await filterBy(page, "Pace", "Met");
    await expect(MAIN(page).getByText("No results.")).toBeVisible();
    await click(MAIN(page).getByRole("button", { name: "Clear filters" }));
    for (const m of s.members) await expect(rowOf(page, m)).toBeVisible();

    const search = MAIN(page)
      .getByRole("searchbox", { name: "Search members" })
      .or(MAIN(page).getByRole("textbox", { name: "Search members" }));
    await search.fill(alphaMet.lastName);
    await expect(rowOf(page, alphaMet)).toBeVisible();
    await expect(rowOf(page, alphaBehind)).toHaveCount(0);
  },
);

test(
  "Confirm a row opens that member's page for the requirement",
  { tag: "@desktop" },
  async ({ context, page }) => {
    const s = await setUp([{ minutes: 60 }]);
    const [m] = s.members as [Person];
    await signIn(context, SEEDED.exec);
    await openProgress(page, s.id);
    const memberPage = new RegExp(`/requirements/${s.id}/members/${m.id}$`);
    await expect(async () => {
      if (!memberPage.test(page.url())) {
        await clickReady(
          rowOf(page, m).getByRole("link", { name: m.lastName }),
        );
      }
      await expect(page).toHaveURL(memberPage, { timeout: 5_000 });
    }).toPass({ timeout: 30_000 });
  },
);

test(
  "Confirm a requirement nobody owes says so, with no action",
  { tag: "@desktop" },
  async ({ context, page }) => {
    const s = await setUp([{ minutes: 0, type: "none" }]);
    await signIn(context, SEEDED.exec);
    await page.goto(`/requirements/${s.id}`);
    await expect(
      MAIN(page).getByText(`No one owes ${s.name} this term.`),
    ).toBeVisible();
    await expect(MAIN(page).getByRole("table")).toHaveCount(0);
  },
);

test(
  "Confirm someone who can add credit by hand sees the table, and a member with neither permission gets a real 404",
  { tag: "@desktop" },
  async ({ context, page }) => {
    const s = await setUp([{ minutes: 60 }]);
    const [m] = s.members as [Person];
    const clerk = await makeMember({
      lastName: `Clerk${tag()}`,
      signIn: true,
    });
    await grantOnly(clerk.id, "add-credit-by-hand");

    await signIn(context, clerk.email);
    await openProgress(page, s.id);
    await expect(rowOf(page, m)).toContainText("Behind");

    await context.clearCookies();
    await signIn(context, SEEDED.plain);
    const res = await page.goto(`/requirements/${s.id}`);
    expect(res?.status()).toBe(404);
    await expect(MAIN(page).getByRole("table")).toHaveCount(0);
    await expect(page.getByText(s.name)).toHaveCount(0);
    await expect(page.getByText(m.lastName)).toHaveCount(0);
  },
);

test("Confirm each filter chip on a phone is named by its visible text followed by ', remove', the page passes axe with the chips showing, and pressing a chip removes its filter", async ({
  context,
  page,
}) => {
  const s = await setUp([
    { minutes: 60, type: "b" },
    { minutes: 6000, type: "b" },
  ]);
  const [behind, met] = s.members as [Person, Person];
  await signIn(context, SEEDED.exec);
  await openProgress(page, s.id);

  await filterBy(page, "Pace", "Behind");
  await filterBy(page, "Account type", s.typeB.name);
  const pace = MAIN(page).getByRole("button", {
    name: "Pace Behind, remove",
    exact: true,
  });
  const type = MAIN(page).getByRole("button", {
    name: `Account type ${s.typeB.name}, remove`,
    exact: true,
  });
  await expect(pace).toBeVisible();
  await expect(type).toBeVisible();
  await expect(pace).toContainText("Pace Behind");
  await expect(type).toContainText(`Account type ${s.typeB.name}`);
  await checkAccessibility(page);

  await expect(rowOf(page, behind)).toBeVisible();
  await expect(rowOf(page, met)).toHaveCount(0);
  await click(pace);
  await expect(pace).toHaveCount(0);
  await expect(type).toBeVisible();
  await expect(rowOf(page, met)).toBeVisible();
});

test(
  "Confirm the progress table shows hours waiting to be counted under a member's figure, and nothing for hours only signed up for",
  { tag: "@desktop" },
  async ({ context, page }, testInfo) => {
    const s = await setUp([{ minutes: 60 }, { minutes: 60 }]);
    const [waiting, signedUp] = s.members as [Person, Person];
    const db = getDb();
    const made: string[] = [];
    // Over and not closed for one member; still to come for the other.
    for (const [member, startsIn] of [
      [waiting, -3],
      [signedUp, 24],
    ] as const) {
      const startsAt = new Date(Date.now() + startsIn * 3_600_000);
      const [e] = await db
        .insert(events)
        .values({
          title: `Waiting ${s.t}`,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 3_600_000),
        })
        .returning({ id: events.id });
      made.push(e!.id);
      await db.insert(eventCredits).values({
        eventId: e!.id,
        kind: "attending",
        position: 0,
        requirementId: s.id,
        amount: 180,
      });
      await db
        .insert(eventSignUps)
        .values({ eventId: e!.id, memberId: member.id });
    }
    try {
      await signIn(context, SEEDED.exec);
      await openProgress(page, s.id);
      await expect(rowOf(page, waiting).getByText("3h waiting")).toBeVisible();
      await expect(rowOf(page, signedUp)).toBeVisible();
      await expect(rowOf(page, signedUp)).not.toContainText(
        /waiting|signed up/,
      );
      await shot(page, testInfo, "requirement-progress-waiting");
    } finally {
      // Left unclosed, they would stay in other specs' closing queues.
      for (const id of made) await db.delete(events).where(eq(events.id, id));
    }
  },
);

/** An officer who can open requirements, with the permissions given. */
async function officerWith(...permissions: string[]) {
  const m = await makeMember({ lastName: `Off${tag()}`, signIn: true });
  for (const permission of permissions) await grantOnly(m.id, permission);
  return m;
}

// Both: the totals box sits beside the table on desktop and under it on a phone.
test(
  "Confirm the Progress tab has a totals box headed with the term, counting members, behind, on pace, met and credit added this week",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const s = await setUp([
      { minutes: 60 },
      { minutes: 120 },
      { minutes: 6000 },
    ]);
    const [term] = await getDb()
      .select({ name: terms.name })
      .from(terms)
      .where(eq(terms.id, THIS_TERM));
    await signIn(context, SEEDED.exec);
    await openProgress(page, s.id);

    const box = totalsBox(page);
    await expect(box).toBeVisible();
    await expect(box.getByRole("heading", { name: term!.name })).toBeVisible();
    await expect(box).toContainText(/Members\s*3/);
    await expect(box).toContainText(/Behind\s*2/);
    await expect(box).toContainText(/On pace\s*0/);
    await expect(box).toContainText(/Met\s*1/);
    // 1h + 2h + 100h, all added just now, in the requirement's unit.
    await expect(box).toContainText(/Credit this week\s*103h/);
    await expect(box).not.toContainText("Events so far");
    await expect(box).not.toContainText("can't meet");
    await shot(page, testInfo, "requirement-progress-totals");
  },
);

test(
  "Confirm Download CSV in the totals box gives a file named for the requirement and term, holding the members the filters leave, with a Downloaded toast",
  { tag: "@desktop" },
  async ({ context, page }, testInfo) => {
    const s = await setUp([{ minutes: 60 }, { minutes: 6000 }]);
    const [behind, met] = s.members as [Person, Person];
    const [term] = await getDb()
      .select({ name: terms.name })
      .from(terms)
      .where(eq(terms.id, THIS_TERM));
    const viewer = await officerWith("set-requirements", "download-csvs");
    await signIn(context, viewer.email);
    await openProgress(page, s.id);
    await filterBy(page, "Pace", "Behind");
    await expect(rowOf(page, met)).toHaveCount(0);

    const file = `progress-table-${s.t}-${term!.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")}.csv`;
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      click(totalsBox(page).getByRole("button", { name: "Download CSV" })),
    ]);
    expect(download.suggestedFilename()).toBe(file);
    await expect(page.getByText(`Downloaded ${file}.`)).toBeVisible();
    const csv = (await readFile(await download.path(), "utf8")).replace(
      /^\uFEFF/,
      "",
    );
    expect(csv.split(/\r?\n/)[0]).toBe(
      "Member,Account type,Progress,Required,Needed by now,Pace",
    );
    expect(csv).toContain(behind.lastName);
    expect(csv).toContain("Behind");
    expect(csv).not.toContain(met.lastName);
    await shot(page, testInfo, "requirement-progress-download");
  },
);

test(
  "Confirm an officer who can open the requirement but not Download CSVs sees the totals with no Download CSV button, not even disabled",
  { tag: "@desktop" },
  async ({ context, page }) => {
    const s = await setUp([{ minutes: 60 }]);
    const viewer = await officerWith("set-requirements");
    await signIn(context, viewer.email);
    await openProgress(page, s.id);
    await expect(totalsBox(page)).toContainText(/Members\s*1/);
    await expect(
      page.getByRole("button", { name: "Download CSV" }),
    ).toHaveCount(0);
    await expect(page.getByText("Download CSV")).toHaveCount(0);
  },
);

test(
  "Confirm the Credit tab shows the same totals box, with Download CSV only for someone allowed to download",
  { tag: "@desktop" },
  async ({ context, page }) => {
    const s = await setUp([{ minutes: 60 }, { minutes: 6000 }]);
    const viewer = await officerWith("set-requirements", "download-csvs");
    await signIn(context, viewer.email);
    await page.goto(`/requirements/${s.id}?tab=credit`);
    await expect(page.getByRole("tab", { name: /^Credit/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const box = totalsBox(page);
    await expect(box).toBeVisible();
    await expect(box).toContainText(/Members\s*2/);
    await expect(box).toContainText(/Behind\s*1/);
    await expect(box).toContainText(/Met\s*1/);
    await expect(
      box.getByRole("button", { name: "Download CSV" }),
    ).toBeVisible();

    const plain = await officerWith("set-requirements");
    await signIn(context, plain.email);
    await page.goto(`/requirements/${s.id}?tab=credit`);
    await expect(totalsBox(page)).toContainText(/Members\s*2/);
    await expect(
      page.getByRole("button", { name: "Download CSV" }),
    ).toHaveCount(0);
  },
);

test(
  "Confirm Hide totals gives the table the full width with Download CSV in the search row, is kept after a reload, and Show totals brings the box back",
  { tag: "@desktop" },
  async ({ context, page }) => {
    const s = await setUp([{ minutes: 60 }, { minutes: 6000 }]);
    const viewer = await officerWith("set-requirements", "download-csvs");
    await signIn(context, viewer.email);
    await openProgress(page, s.id);

    const hide = page.getByRole("button", { name: "Hide totals", exact: true });
    const show = page.getByRole("button", { name: "Show totals", exact: true });
    const download = page.getByRole("button", {
      name: "Download CSV",
      exact: true,
    });
    const search = MAIN(page)
      .getByRole("searchbox", { name: "Search members" })
      .or(MAIN(page).getByRole("textbox", { name: "Search members" }));
    const table = MAIN(page).getByRole("table");
    const choose = (button: Locator) =>
      Promise.all([
        page.waitForResponse((r) => r.request().method() === "POST" && r.ok()),
        click(button),
      ]);

    await expect(totalsBox(page)).toBeVisible();
    await expect(show).toHaveCount(0);
    const before = (await table.boundingBox())!.width;

    await choose(hide);
    await expect(totalsBox(page)).toBeHidden();
    await expect(show).toBeVisible();
    await expect(hide).toHaveCount(0);
    await expect(download).toHaveCount(1);
    // Download CSV sits in the same row as the search field.
    const field = (await search.boundingBox())!;
    const button = (await download.boundingBox())!;
    expect(
      Math.abs(button.y + button.height / 2 - (field.y + field.height / 2)),
    ).toBeLessThan(field.height);
    expect((await table.boundingBox())!.width).toBeGreaterThan(before);

    await page.reload();
    await expect(show).toBeVisible();
    await expect(totalsBox(page)).toBeHidden();
    await expect(download).toHaveCount(1);

    await choose(show);
    await expect(totalsBox(page)).toBeVisible();
    await expect(hide).toBeVisible();
    await expect(
      totalsBox(page).getByRole("button", { name: "Download CSV" }),
    ).toBeVisible();
  },
);

test(
  "Confirm at desktop the Progress table has no Status column while the totals show, with the account type under the member's name, and a Status column once the totals are hidden",
  { tag: "@desktop" },
  async ({ context, page }) => {
    const s = await setUp([{ minutes: 60 }]);
    const [member] = s.members as [Person];
    const viewer = await officerWith("set-requirements");
    await signIn(context, viewer.email);
    await openProgress(page, s.id);

    await expect(totalsBox(page)).toBeVisible();
    await expect(header(page, "Status")).toHaveCount(0);
    await expect(header(page, "Pace")).toBeVisible();
    await expect(rowOf(page, member).getByRole("cell").first()).toContainText(
      s.typeA.name,
    );

    await Promise.all([
      page.waitForResponse((r) => r.request().method() === "POST" && r.ok()),
      click(page.getByRole("button", { name: "Hide totals", exact: true })),
    ]);
    await expect(totalsBox(page)).toBeHidden();
    await expect(header(page, "Status")).toBeVisible();
    await expect(header(page, "Pace")).toBeVisible();
    await expect(rowOf(page, member)).toContainText(s.typeA.name);
  },
);

test(
  "Confirm at desktop a hand credit's part and note sit under From while the totals show, with no Part or Note columns, and the columns return once the totals are hidden",
  { tag: "@desktop" },
  async ({ context, page }) => {
    const s = await setUp([]);
    const student = await makeMember({ lastName: `Stu${s.t}` });
    const officer = await officerWith("set-requirements", "add-credit-by-hand");
    const part = `Campus ${s.t}`;
    const note = `Tutoring at Hoover ${s.t}`;
    const [partRow] = await getDb()
      .insert(requirementParts)
      .values({ requirementId: s.id, name: part, position: 0 })
      .returning({ id: requirementParts.id });
    await getDb().insert(credits).values({
      requirementId: s.id,
      termId: THIS_TERM,
      memberId: student.id,
      amount: 120,
      addedByMemberId: officer.id,
      partId: partRow!.id,
      note,
    });
    await signIn(context, officer.email);
    await page.goto(`/requirements/${s.id}?tab=credit`);
    await expect(page.getByRole("tab", { name: /^Credit/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    const credit = rowOf(page, student);
    await expect(totalsBox(page)).toBeVisible();
    await expect(header(page, "From")).toBeVisible();
    await expect(header(page, "Part")).toHaveCount(0);
    await expect(header(page, "Note")).toHaveCount(0);
    const from = credit
      .getByRole("cell")
      .filter({
        hasText: new RegExp(
          `Added by .*${officer.lastName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
        ),
      })
      .filter({ hasNotText: student.lastName });
    await expect(from).toContainText(part);
    await expect(from).toContainText(note);

    await Promise.all([
      page.waitForResponse((r) => r.request().method() === "POST" && r.ok()),
      click(page.getByRole("button", { name: "Hide totals", exact: true })),
    ]);
    await expect(totalsBox(page)).toBeHidden();
    await expect(header(page, "Part")).toBeVisible();
    await expect(header(page, "Note")).toBeVisible();
    await expect(credit).toContainText(part);
    await expect(credit).toContainText(note);
  },
);

test("Confirm a requirement's Progress and Credit tabs show the list first and the totals under it on a phone, with the totals still above it on a tablet and beside it on a computer", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUp([{ minutes: 60 }, { minutes: 6000 }]);
  await signIn(context, SEEDED.exec);

  /** Where the totals are from the list, on the tab on screen. */
  const place = async (list: Locator) => {
    const box = (await list.boundingBox())!;
    const totals = (await totalsBox(page).boundingBox())!;
    if (totals.x >= box.x + box.width) return "beside";
    if (totals.y >= box.y + box.height - 1) return "under";
    if (totals.y + totals.height <= box.y + 1) return "above";
    return "overlapping";
  };
  for (const [width, height, where] of [
    [390, 844, "under"],
    [768, 1024, "above"],
    [1280, 800, "beside"],
  ] as const) {
    await page.setViewportSize({ width, height });
    await openProgress(page, s.id);
    await expect(totalsBox(page)).toBeVisible();
    await expect
      .poll(() => place(MAIN(page).getByRole("table")), {
        message: `Progress at ${width}px`,
      })
      .toBe(where);
    await shot(page, testInfo, `requirement progress totals ${where}`);

    await click(page.getByRole("tab", { name: "Credit" }));
    const credit = MAIN(page).getByRole("tabpanel", { name: "Credit" });
    await expect(totalsBox(page)).toBeVisible();
    // The tab's own list, not the column of totals that shares the panel.
    const list = credit.getByRole("table").or(credit.getByRole("list")).first();
    await expect(list).toBeVisible();
    await expect
      .poll(() => place(list), { message: `Credit at ${width}px` })
      .toBe(where);
  }
});
