import { randomInt } from "node:crypto";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  credits,
  eventCredits,
  events,
  eventSignUps,
  grants,
  requirementOverrides,
  requirements,
  requirementTargets,
  requirementTerms,
  rolePermissions,
  roles,
  terms,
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
import { needsDatabase, shot } from "./shell-helpers";
import { expectInfoButton, expectNextTo } from "./tooltip-helpers";

// A member's progress, screens: the "My progress" box on Home and the
// "Progress" section of Requirements (/tasks). The rules (this term, year and
// all time, behind, caps, who may read) are in member-progress.test.ts.
//
// Every test makes its own account type, member and requirements with unique
// names. The e2e database's current term is the seeded Fall 2026, and the
// clock can't be pinned here, so these tests pick amounts that are the same
// on any day of the term: 1h of 100h is always behind, enough credit is always
// met, and nothing is asserted about the exact "needed by now" figure.
//
// What the tests expect on screen (from the design): a box headed "My
// progress" on Home and a section headed "Progress" on Requirements; one row
// per requirement with its name, a status label ("Behind", "Met"), the bar as
// an image named like "1%, behind", a left figure "1h of 100h done", the right
// figure "Done for this term" when met, "4 this term" for a counter with no
// label, " · Adjusted" with an info button named "About Adjusted" for an
// officer's change, a summary like "1 behind" beside the heading, and the one
// muted row "You don't owe any requirements this term." for a member who owes
// nothing. Rows are found by their text inside the page's main area.
//
// Two info buttons explain terms on these rows: "About Adjusted" after the
// marker, and "About needed by now" after the "needed by now" figure. The
// figure shows on another member's row (an officer's view of a profile), where
// the member's own row says what is left to sign up for instead.

needsDatabase();

const MAIN = (page: Page) => page.getByRole("main");

async function setUp(
  over: {
    kind?: "hours" | "count" | "counter";
    target?: number | null;
    credit?: number;
    override?: { amount: number; reason: string };
    noType?: boolean;
  } = {},
) {
  const db = getDb();
  const t = tag();
  const type = await makeAccountType(`Progress type ${t}`);
  const member = await makeMember({
    lastName: `Prog${t}`,
    signIn: true,
    typeId: over.noType ? undefined : type.id,
  });
  const name = `Progress ${t}`;
  const [r] = await db
    .insert(requirements)
    .values({ name, color: "green", kind: over.kind ?? "hours" })
    .returning({ id: requirements.id });
  await db
    .insert(requirementTerms)
    .values({ requirementId: r!.id, termId: THIS_TERM });
  if (over.target) {
    await db.insert(requirementTargets).values({
      requirementId: r!.id,
      termId: THIS_TERM,
      accountTypeId: type.id,
      amount: over.target,
    });
  }
  if (over.override) {
    await db.insert(requirementOverrides).values({
      requirementId: r!.id,
      termId: THIS_TERM,
      memberId: member.id,
      amount: over.override.amount,
      reason: over.override.reason,
    });
  }
  const addCredit = async (amount: number) => {
    await db.insert(credits).values({
      requirementId: r!.id,
      termId: THIS_TERM,
      memberId: member.id,
      amount,
    });
  };
  if (over.credit) await addCredit(over.credit);
  return { member, name, requirementId: r!.id, type, addCredit };
}

async function officerWith(...permissions: string[]) {
  const officer = await makeMember({
    lastName: `Officer${tag()}`,
    signIn: true,
  });
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Progress ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values(
      permissions.map((permission) => ({ roleId: role!.id, permission })),
    );
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: officer.id });
  return officer;
}

test("Confirm a member with credits sees each requirement's progress with a bar and a Behind mark on Home", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUp({ target: 6000, credit: 60 }); // 1h of 100h
  await signIn(context, s.member.email);
  await page.goto("/");
  const main = MAIN(page);
  await expect(
    main.getByRole("heading", { name: "My progress" }),
  ).toBeVisible();
  await expect(main.getByText(s.name, { exact: true })).toBeVisible();
  await expect(main.getByText("1h of 100h done")).toBeVisible();
  await expect(main.getByText("Behind", { exact: true })).toBeVisible();
  await expect(main.getByRole("img", { name: /^1%, behind/ })).toBeVisible();
  await expect(main.getByText(/1 behind/).first()).toBeVisible();
  await shot(page, testInfo, "my-progress-behind");
});

test("Confirm the same progress shows on Requirements, and a member who has done it all sees Met", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUp({ target: 600, credit: 650 }); // 10h owed, 10h 50m done
  await signIn(context, s.member.email);
  await page.goto("/tasks");
  const main = MAIN(page);
  await expect(main.getByRole("heading", { name: "Progress" })).toBeVisible();
  await expect(main.getByText(s.name, { exact: true })).toBeVisible();
  await expect(main.getByText("10h 50m of 10h done")).toBeVisible();
  await expect(main.getByText("Met", { exact: true })).toBeVisible();
  await expect(main.getByText("Done for this term")).toBeVisible();
  await expect(main.getByText("Behind", { exact: true })).toHaveCount(0);
  await shot(page, testInfo, "requirements-progress-met");
});

test("Confirm an override's target is the one the progress row uses, with the Adjusted marker and never the reason", async ({
  context,
  page,
}, testInfo) => {
  const reason = `Family emergency ${tag()}`;
  // The type owes 100h, the member's override 1h: 2h done is met on the override.
  const s = await setUp({
    target: 6000,
    credit: 120,
    override: { amount: 60, reason },
  });
  await signIn(context, s.member.email);
  await page.goto("/tasks");
  const main = MAIN(page);
  await expect(main.getByText("2h of 1h done")).toBeVisible();
  await expect(main.getByText("Met", { exact: true })).toBeVisible();
  await expect(main.getByText("Adjusted")).toBeVisible();
  await expect(
    main.getByRole("button", { name: "About Adjusted" }),
  ).toBeVisible();
  await expect(page.getByText(reason)).toHaveCount(0);
  await shot(page, testInfo, "progress-adjusted");
});

test("Confirm a credit added shows in the total on the next load, with no running total kept", async ({
  context,
  page,
}) => {
  const s = await setUp({ target: 6000, credit: 60 });
  await signIn(context, s.member.email);
  await page.goto("/tasks");
  await expect(MAIN(page).getByText("1h of 100h done")).toBeVisible();

  await s.addCredit(150);
  await page.reload();
  await expect(MAIN(page).getByText("3h 30m of 100h done")).toBeVisible();
  await expect(MAIN(page).getByText("1h of 100h done")).toHaveCount(0);
});

test("Confirm a requirement with no target is a counter with its count and no Behind mark", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUp({ kind: "counter", credit: 4 });
  await signIn(context, s.member.email);
  await page.goto("/tasks");
  const main = MAIN(page);
  await expect(main.getByText(s.name, { exact: true })).toBeVisible();
  await expect(main.getByText("4 this term")).toBeVisible();
  await expect(main.getByText("Behind", { exact: true })).toHaveCount(0);
  await expect(main.getByText("On pace", { exact: true })).toHaveCount(0);
  await shot(page, testInfo, "progress-counter");
});

test("Confirm a member who owes nothing sees one muted row saying so on Home and Requirements", async ({
  context,
  page,
}) => {
  const s = await setUp({ target: 6000, noType: true });
  await signIn(context, s.member.email);
  for (const path of ["/", "/tasks"]) {
    await page.goto(path);
    await expect(
      MAIN(page).getByText("You don't owe any requirements this term."),
    ).toBeVisible();
    await expect(MAIN(page).getByText(s.name, { exact: true })).toHaveCount(0);
  }
});

test("Confirm another member's progress is shown only to someone with permission for requirements", async ({
  context,
  page,
}) => {
  const s = await setUp({ target: 6000, credit: 60 });
  const peer = await makeMember({ lastName: `Peer${tag()}`, signIn: true });
  const officer = await officerWith("set-requirements");

  await signIn(context, peer.email);
  await page.goto(`/members/${s.member.id}`);
  await expect(MAIN(page)).toBeVisible();
  await expect(MAIN(page).getByText(s.name, { exact: true })).toHaveCount(0);
  await expect(MAIN(page).getByText("1h of 100h")).toHaveCount(0);

  await context.clearCookies();
  await signIn(context, officer.email);
  await page.goto(`/members/${s.member.id}`);
  await expect(MAIN(page).getByText(s.name, { exact: true })).toBeVisible();
  await expect(MAIN(page).getByText(/1h of 100h/)).toBeVisible();
  // An officer's view of someone else shows no "signed up" segment or wording.
  await expect(MAIN(page).getByText(/signed up/)).toHaveCount(0);
});

/**
 * A day in a past year that no term covers. Terms never overlap, so two tests
 * holding the same day would refuse each other's term: draw from a wide range
 * and again while a term covers the day.
 */
async function freeDay() {
  const pad = (n: number) => String(n).padStart(2, "0");
  for (;;) {
    const day = `${randomInt(1900, 2019)}-${pad(randomInt(1, 13))}-${pad(randomInt(1, 29))}`;
    const { rows } = await getDb().$client.query(
      "select 1 from terms where starts_on <= $1 and ends_on >= $1 limit 1",
      [day],
    );
    if (rows.length === 0) return day;
  }
}

// "This year" and "All time": one plain line under every progress row. This
// year is the terms starting in the same calendar year up to the current one
// (the seeded Spring 2026 shares Fall 2026's year); all time is every earlier
// term too. Each test adds a short-lived term in an earlier year of its own
// and removes it afterwards.
async function withEarlierYearTerm(
  requirementId: string,
  memberId: string,
  amount: number,
  run: () => Promise<void>,
) {
  const db = getDb();
  const day = await freeDay();
  const [term] = await db
    .insert(terms)
    .values({
      name: `Earlier ${tag()}`,
      startsOn: day,
      requirementsStartOn: day,
      endsOn: day,
      isCurrent: false,
    })
    .returning({ id: terms.id });
  try {
    await db
      .insert(requirementTerms)
      .values({ requirementId, termId: term!.id });
    await db
      .insert(credits)
      .values({ requirementId, termId: term!.id, memberId, amount });
    await run();
  } finally {
    await db.delete(credits).where(eq(credits.termId, term!.id));
    await db
      .delete(requirementTerms)
      .where(eq(requirementTerms.termId, term!.id));
    await db.delete(terms).where(eq(terms.id, term!.id));
  }
}

async function earlierTermCredit(
  s: Awaited<ReturnType<typeof setUp>>,
  amount: number,
) {
  const db = getDb();
  await db
    .insert(requirementTerms)
    .values({ requirementId: s.requirementId, termId: LAST_TERM });
  await db.insert(credits).values({
    requirementId: s.requirementId,
    termId: LAST_TERM,
    memberId: s.member.id,
    amount,
  });
}

test("Confirm each progress row on Home and Requirements shows this year's and all time's hours as one plain line", async ({
  context,
  page,
}, testInfo) => {
  // Minutes: 1h 30m this term, 23h earlier in the year, 87h 30m in an earlier year.
  const s = await setUp({ target: 6000, credit: 90 });
  await earlierTermCredit(s, 1380);
  await withEarlierYearTerm(s.requirementId, s.member.id, 5250, async () => {
    await signIn(context, s.member.email);
    for (const path of ["/", "/tasks"]) {
      await page.goto(path);
      await expect(MAIN(page).getByText(s.name, { exact: true })).toBeVisible();
      await expect(
        MAIN(page).getByText("This year 24h 30m · All time 112h"),
      ).toBeVisible();
    }
    await shot(page, testInfo, "progress-year-and-all-time");
  });
});

test("Confirm the line shows zeros when a member has no credit at all", async ({
  context,
  page,
}) => {
  const s = await setUp({ target: 6000 });
  await signIn(context, s.member.email);
  await page.goto("/tasks");
  await expect(MAIN(page).getByText(s.name, { exact: true })).toBeVisible();
  await expect(
    MAIN(page).getByText("This year 0h · All time 0h"),
  ).toBeVisible();
});

test("Confirm a counter row shows the line too, with plain counts and no noun", async ({
  context,
  page,
}) => {
  const s = await setUp({ kind: "counter", credit: 4 });
  await earlierTermCredit(s, 5);
  await withEarlierYearTerm(s.requirementId, s.member.id, 22, async () => {
    await signIn(context, s.member.email);
    await page.goto("/tasks");
    await expect(MAIN(page).getByText("4 this term")).toBeVisible();
    await expect(
      MAIN(page).getByText("This year 9 · All time 31"),
    ).toBeVisible();
  });
});

test("Confirm an officer sees the same line on a member's profile", async ({
  context,
  page,
}) => {
  const s = await setUp({ target: 6000, credit: 90 });
  await earlierTermCredit(s, 1380);
  const officer = await officerWith("set-requirements");
  await signIn(context, officer.email);
  await page.goto(`/members/${s.member.id}`);
  await expect(MAIN(page).getByText(s.name, { exact: true })).toBeVisible();
  await expect(
    MAIN(page).getByText("This year 24h 30m · All time 24h 30m"),
  ).toBeVisible();
});

test("Confirm the Adjusted marker's info button explains itself on hover, focus, click and Enter, and closes on Escape or a click outside", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUp({
    target: 6000,
    credit: 120,
    override: { amount: 60, reason: `Family emergency ${tag()}` },
  });
  await signIn(context, s.member.email);
  await page.goto("/tasks");
  const main = MAIN(page);
  const button = main.getByRole("button", {
    name: "About Adjusted",
    exact: true,
  });
  await expectNextTo(main.getByText("Adjusted"), button);
  await expectInfoButton(page, testInfo, {
    button,
    text: "Changed for this term by the requirement's owner.",
    shotName: "about-adjusted",
    outside: main.getByRole("heading", { name: "Progress" }),
  });
});

test("Confirm an officer looking at a member's progress sees an info button after the needed by now figure that explains it", async ({
  context,
  page,
}, testInfo) => {
  // One minute short of 10,000h is on pace on any day of the term (the clock
  // can't be pinned here): it is behind only in the last seconds of the term's
  // last day, and the figure shows on a row that isn't met.
  const s = await setUp({ target: 600_000, credit: 599_999 });
  const officer = await officerWith("set-requirements");
  await signIn(context, officer.email);
  await page.goto(`/members/${s.member.id}`);
  const main = MAIN(page);
  await expect(main.getByText(s.name, { exact: true })).toBeVisible();
  const button = main.getByRole("button", {
    name: "About needed by now",
    exact: true,
  });
  await expectNextTo(main.getByText(/needed by now/), button);
  await expectInfoButton(page, testInfo, {
    button,
    text: "Where you'd be if you spread this term's required amount evenly from the day requirements start to the term's last day.",
    shotName: "about-needed-by-now",
    outside: page.getByRole("heading", { level: 1 }),
  });
});

test("Confirm an officer sees hours waiting to be counted on a member's profile and on their page for the requirement, but not hours only signed up for", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUp({ target: 480, credit: 270 });
  const officer = await officerWith("set-requirements");
  const db = getDb();
  const made: string[] = [];
  // 3h over and not closed, and 1h still to come.
  for (const [startsIn, amount] of [
    [-3, 180],
    [24, 60],
  ] as const) {
    const startsAt = new Date(Date.now() + startsIn * 3_600_000);
    const [e] = await db
      .insert(events)
      .values({
        title: `Waiting ${tag()}`,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3_600_000),
      })
      .returning({ id: events.id });
    made.push(e!.id);
    await db.insert(eventCredits).values({
      eventId: e!.id,
      kind: "attending",
      position: 0,
      requirementId: s.requirementId,
      amount,
    });
    await db
      .insert(eventSignUps)
      .values({ eventId: e!.id, memberId: s.member.id });
  }
  try {
    await signIn(context, officer.email);
    for (const path of [
      `/members/${s.member.id}`,
      `/requirements/${s.requirementId}/members/${s.member.id}`,
    ]) {
      await page.goto(path);
      const main = MAIN(page);
      await expect(
        main.getByRole("heading", { name: "Progress" }),
      ).toBeVisible();
      await expect(
        main.getByText("4h 30m of 8h done · 3h waiting to be counted"),
      ).toBeVisible();
      // Whether 4h 30m is on pace depends on the day this runs.
      await expect(
        main.getByRole("img", {
          name: /^56%, (on pace|behind), 3h waiting to be counted$/,
        }),
      ).toBeVisible();
      await expect(main.getByText(/signed up/)).toHaveCount(0);
    }
    await shot(page, testInfo, "member-waiting");
  } finally {
    // Left unclosed, they would stay in other specs' closing queues.
    for (const id of made) await db.delete(events).where(eq(events.id, id));
  }
});
