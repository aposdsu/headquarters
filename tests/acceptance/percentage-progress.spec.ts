import type { Locator, Page } from "@playwright/test";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  accountTypes,
  eventAttendanceDecisions,
  eventCredits,
  events,
  requirementTargets,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { removeMeetings, setUpMeetings } from "./percentage-progress-helpers";
import { makeMember, tag, THIS_TERM } from "./roster-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";

// Percentage requirements, screens: the progress rows on Home and Requirements,
// the officer's progress table, and a required amount of 0%. Which events count
// is in percentage-progress.test.ts; the chapter's "so far" view is in
// percentage-progress.alone.spec.ts.

needsDatabase();
test.afterEach(removeMeetings);

// A row's left figure is matched from the start of its text: the year and
// all-time line under it says the same words after "This year".
const MAIN = (page: Page) => page.getByRole("main");

test("Confirm a member who attended 3 of the first 4 of 12 meetings reads 3 of 12 attended with 6 more to sign up for", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUpMeetings({ attended: 3, missed: 1, left: 8 });
  await signIn(context, s.member.email);
  for (const path of ["/", "/tasks"]) {
    await page.goto(path);
    const main = MAIN(page);
    await expect(main.getByText(s.name, { exact: true })).toBeVisible();
    await expect(main.getByText(/^3 of 12 attended/)).toBeVisible();
    await expect(
      main.getByRole("link", {
        name: `6 more to sign up for, ${s.name}`,
        exact: true,
      }),
    ).toBeVisible();
    // 3 of the 4 held is the required 75%, so they aren't behind.
    await expect(main.getByText("On pace", { exact: true })).toBeVisible();
    await expect(main.getByText("Behind", { exact: true })).toHaveCount(0);
    await expect(
      main.getByRole("img", { name: "33%, needs 6 of the 8 left" }),
    ).toBeVisible();
  }
  await shot(page, testInfo, "percentage-progress-rows");
});

test("Confirm a percentage requirement's year, all-time and signed-up figures are counts of meetings, not percentages", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUpMeetings({
    attended: 3,
    missed: 1,
    left: 7,
    signedUp: 1,
  });
  await signIn(context, s.member.email);
  for (const path of ["/", "/tasks"]) {
    await page.goto(path);
    const main = MAIN(page);
    await expect(
      main.getByText("3 of 12 attended · 1 signed up"),
    ).toBeVisible();
    await expect(
      main.getByText("This year 3 of 12 attended · All time 3 of 12"),
    ).toBeVisible();
    await expect(
      main.getByRole("img", { name: /^33%, [^%]*\b1 signed up$/ }),
    ).toBeVisible();
  }
  await shot(page, testInfo, "percentage-progress-signed-up");
});

test("Confirm a member who owes 0% and has attended meetings sees how many, then 0% required", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUpMeetings({ attended: 2, left: 10, percent: 0 });
  await signIn(context, s.member.email);
  await page.goto("/tasks");
  const main = MAIN(page);
  await expect(main.getByText("2 of 12 attended · 0% required")).toBeVisible();
  await expect(
    main.getByText("This year 2 of 12 attended · All time 2 of 12"),
  ).toBeVisible();
  await expect(
    main.getByRole("img", { name: "100%, met, 0 required" }),
  ).toBeVisible();
  await shot(page, testInfo, "percentage-progress-zero-attended");
});

test("Confirm a member under the required percentage of the meetings held so far shows as behind", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUpMeetings({ attended: 6, missed: 3, left: 3 });
  await signIn(context, s.member.email);
  await page.goto("/tasks");
  const main = MAIN(page);
  await expect(main.getByText(/^6 of 12 attended/)).toBeVisible();
  await expect(
    main.getByRole("link", {
      name: `3 more to sign up for, ${s.name}`,
      exact: true,
    }),
  ).toBeVisible();
  await expect(main.getByText("Behind", { exact: true })).toBeVisible();
  await shot(page, testInfo, "percentage-progress-behind");
});

test("Confirm a member who needs 1 of the last 5 meetings doesn't show as behind", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUpMeetings({ attended: 11, left: 5 });
  await signIn(context, s.member.email);
  await page.goto("/tasks");
  const main = MAIN(page);
  await expect(main.getByText(/^11 of 16 attended/)).toBeVisible();
  await expect(
    main.getByRole("link", {
      name: `1 more to sign up for, ${s.name}`,
      exact: true,
    }),
  ).toBeVisible();
  await expect(main.getByText("On pace", { exact: true })).toBeVisible();
  await expect(main.getByText("Behind", { exact: true })).toHaveCount(0);
  await shot(page, testInfo, "percentage-progress-on-pace");
});

test("Confirm a member who needs more meetings than are left sees Can't meet with how many they need and how many are left", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUpMeetings({ missed: 4, left: 8 });
  await signIn(context, s.member.email);
  await page.goto("/tasks");
  const main = MAIN(page);
  await expect(main.getByText(/^0 of 12 attended/)).toBeVisible();
  await expect(main.getByText("Can't meet", { exact: true })).toBeVisible();
  await expect(main.getByText("Needs 9, only 8 left")).toBeVisible();
  await shot(page, testInfo, "percentage-progress-cant-meet");
});

test("Confirm a member who has attended enough meetings sees Met and Done for this term", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUpMeetings({ attended: 9, left: 3 });
  await signIn(context, s.member.email);
  await page.goto("/tasks");
  const main = MAIN(page);
  await expect(main.getByText(/^9 of 12 attended/)).toBeVisible();
  await expect(main.getByText("Met", { exact: true })).toBeVisible();
  await expect(main.getByText("Done for this term")).toBeVisible();
  await shot(page, testInfo, "percentage-progress-met");
});

test("Confirm a meeting the member is excused from comes off the total and what they need, and is noted as excused", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUpMeetings({ attended: 2, excused: 1, left: 6 });
  await signIn(context, s.member.email);
  await page.goto("/tasks");
  const main = MAIN(page);
  await expect(main.getByText(/^2 of 8 attended/)).toBeVisible();
  await expect(main.getByText(/·\s*1 excused/)).toBeVisible();
  await expect(
    main.getByRole("link", {
      name: `4 more to sign up for, ${s.name}`,
      exact: true,
    }),
  ).toBeVisible();
  await shot(page, testInfo, "percentage-progress-excused");
});

test("Confirm the requirement's progress table shows each member's meetings attended, what's required and what they still need", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUpMeetings({ attended: 3, missed: 1, left: 8 });
  await signIn(context, SEEDED.exec);
  await page.goto(`/requirements/${s.requirementId}`);
  const row = MAIN(page).getByRole("row").filter({ hasText: s.lastName });
  await expect(row.getByText("3 of 12")).toBeVisible();
  await expect(row.getByText("75% (9)")).toBeVisible();
  await expect(row.getByText("Needs 6 of the 8 left")).toBeVisible();
  // The pace label is in the row twice, one column hidden at each width.
  await expect(
    row.getByText("On pace", { exact: true }).filter({ visible: true }),
  ).toBeVisible();
  await shot(page, testInfo, "percentage-progress-table");
});

test("Confirm someone with 'set requirements' saves 0% for a type that builds on another, and its members show as met", async ({
  context,
  page,
}, testInfo) => {
  // The first type owes 75%; the one that builds on it has no amount of its own.
  const s = await setUpMeetings({ missed: 1, left: 3 });
  const t = tag();
  const child = `Child type ${t}`;
  const db = getDb();
  const [row] = await db
    .insert(accountTypes)
    .values({ name: child, pluralName: `${child}s`, buildsOnId: s.type.id })
    .returning({ id: accountTypes.id });
  const member = await makeMember({
    lastName: `Zero${t}`,
    signIn: true,
    typeId: row!.id,
  });

  await signIn(context, SEEDED.exec);
  await page.goto(`/requirements/${s.requirementId}`);
  await click(
    MAIN(page)
      .getByRole("link", { name: "Edit" })
      .filter({ visible: true })
      .first(),
  );
  await page.getByLabel(child, { exact: true }).fill("0");
  await expect(page.getByText("0 required", { exact: true })).toBeVisible();
  await shot(page, testInfo, "requirement-form-zero-percent");
  await click(page.getByRole("button", { name: "Save changes" }));
  const confirm = page.getByRole("button", { name: "Save new amounts" });
  // A member's required amount changes, so HQ always asks first.
  await expect(confirm).toBeVisible();
  await click(confirm);
  await expect(page.getByText("Saved.")).toBeVisible();

  const saved = await db.select().from(requirementTargets);
  expect(
    saved.find(
      (r) =>
        r.requirementId === s.requirementId &&
        r.termId === THIS_TERM &&
        r.accountTypeId === row!.id,
    )?.amount,
  ).toBe(0);

  await context.clearCookies();
  await signIn(context, member.email);
  await page.goto("/tasks");
  const main = MAIN(page);
  await expect(main.getByText(s.name, { exact: true })).toBeVisible();
  await expect(main.getByText("0% required")).toBeVisible();
  await expect(main.getByText("Met", { exact: true })).toBeVisible();
  await expect(main.getByText("Done for this term")).toBeVisible();
  await expect(
    main.getByRole("img", { name: "100%, met, 0 required" }),
  ).toBeVisible();
  await shot(page, testInfo, "percentage-progress-zero");
});

/** Sets the table's Pace filter, through the Filter panel on phones. */
async function choosePace(page: Page, pace: "Behind" | "Can't meet") {
  let scope: Page | Locator = page;
  if (isPhone(page)) {
    await click(page.getByRole("button", { name: "Filter" }));
    scope = page.getByRole("dialog");
  }
  const field = scope.getByRole("combobox", { name: "Pace" });
  if (await field.evaluate((el) => el.tagName === "SELECT")) {
    await field.selectOption({ label: pace });
  } else {
    await click(field);
    await click(scope.getByRole("option", { name: pace, exact: true }));
  }
  if (isPhone(page)) await page.keyboard.press("Escape");
}

test("Confirm filtering the progress table by Behind shows everyone the behind count counts, those who can't meet it included, and Can't meet shows only them", async ({
  context,
  page,
}, testInfo) => {
  // 4 meetings done and 4 left, so 6 are needed. Attending none can't be made
  // up, 2 of the 4 held is under 75% (behind), and 3 of them is 75% (not).
  const s = await setUpMeetings({ missed: 4, left: 4 });
  const db = getDb();
  const done = await db
    .select({ id: events.id })
    .from(events)
    .innerJoin(eventCredits, eq(eventCredits.eventId, events.id))
    .where(
      and(
        eq(eventCredits.requirementId, s.requirementId),
        isNotNull(events.closedAt),
      ),
    )
    .orderBy(asc(events.startsAt));
  const t = tag();
  const attending = async (lastName: string, count: number) => {
    const m = await makeMember({ lastName, typeId: s.type.id });
    await db.insert(eventAttendanceDecisions).values(
      done.slice(0, count).map((e) => ({
        eventId: e.id,
        memberId: m.id,
        decision: "approved" as const,
      })),
    );
    return lastName;
  };
  const behind = await attending(`Trailing${t}`, 2);
  const onPace = await attending(`Steady${t}`, 3);

  await signIn(context, SEEDED.exec);
  await page.goto(`/requirements/${s.requirementId}`);
  const row = (name: string) =>
    MAIN(page).getByRole("row").filter({ hasText: name });
  const totals = page.getByRole("complementary", { name: "Totals" });
  await expect(totals).toContainText(/Members\s*3/);
  await expect(totals).toContainText(/Behind\s*2, 1 can't meet/);

  await choosePace(page, "Behind");
  await expect(row(behind)).toBeVisible();
  await expect(row(s.lastName)).toBeVisible();
  await expect(row(onPace)).toHaveCount(0);
  await shot(page, testInfo, "percentage-progress-filter-behind");

  await choosePace(page, "Can't meet");
  await expect(row(s.lastName)).toBeVisible();
  await expect(row(behind)).toHaveCount(0);
  await expect(row(onPace)).toHaveCount(0);
});
