// Acceptance tests for the member details report's screens. The file's
// contents, field privacy and the refusals are in reports.test.ts (Vitest).
//
// The report lists every member in the e2e database, which other specs add to,
// so these look only for members they made and never assert a total.
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  eventAttendanceDecisions,
  eventCredits,
  events,
  eventSignUps,
  memberAccountTypes,
  terms,
} from "../../server/db/schema.ts";
import { seedTerms } from "../../server/db/seed.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { expect, test } from "../support/test";
import { officerWith, order, query } from "./officer-table-helpers";
import { answer, cleanUpFields, makeField } from "./profile-fields-helpers";
import {
  LAST_SLUG,
  LAST_TERM,
  PROGRESS,
  THIS_SLUG,
  addCredit,
  arrangeDues,
  auditedDownloads,
  cellAt,
  chooseFilter,
  copyWith,
  makeRequirement,
  makeTreasurer,
  openProgress,
  progressScene,
  readCsv,
  removeMember,
  rowOf,
  searchField,
} from "./reports-helpers";
import {
  THIS_TERM,
  makeAccountType,
  makeMany,
  makeMember,
  tag,
} from "./roster-helpers";
import {
  boxOf,
  cutShort,
  enlarge,
  expectStackedBoxes,
  expectWholeWords,
  inside,
  largeTextBrowser,
  seen,
  splitWords,
} from "./large-text-helpers";
import { expectFigureBeside } from "./layout-helpers";
import { click, isPhone, needsDatabase, seenText, shot } from "./shell-helpers";

needsDatabase();
test.afterEach(async () => {
  if (process.env.DATABASE_URL) await cleanUpFields();
});

const REPORTS = "/reports";
const REPORT = "/reports/member-details";
const PHONE = "+1 (555) 010-0000";

const main = (page: Page) => page.getByRole("main");
const downloadButton = (page: Page) =>
  page.getByRole("button", { name: "Download CSV", exact: true });

test("Confirm an officer opens Member details from Reports and downloads a CSV of members without the fields they can't see", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith("view-reports", "download-csvs");
  const field = await makeField("Locker code", { visibility: "private" });
  const member = await makeMember({
    lastName: `Report${tag()}`,
    phone: PHONE,
  });
  const secret = `locker-${tag()}`;
  await answer(member.id, { [field.id]: secret });
  // More than a page of most lists, to show the report isn't paginated.
  const prefix = `Many${tag()}`;
  const type = await makeAccountType(`Type ${tag()}`);
  await makeMany(prefix, 60, type.id);

  await signIn(context, officer.email);
  await page.goto(REPORTS);
  await click(page.getByRole("link", { name: "Custom reports" }));
  await expect(
    main(page).getByText("Ready-made", { exact: true }),
  ).toBeVisible();
  await expect(
    main(page).getByText("Attendance at each event this term", { exact: true }),
  ).toBeVisible();
  await click(main(page).getByRole("link", { name: /^Member details/ }));
  // With the report builder on, the row opens in the report view.
  await expect(page).toHaveURL(/\/reports\/new\?ready=/);
  await expect(
    page.getByRole("heading", { name: "Member details", level: 1 }),
  ).toBeVisible();

  await page.goto(REPORT);
  // The way back is in the app bar on phones and beside the title on desktop.
  const bar = isPhone(page) ? page.getByRole("banner") : main(page);
  await expect(
    bar.getByRole("link", { name: "Reports", exact: true }),
  ).toBeVisible();

  // The whole response, the data sent with the page included.
  const res = await page.goto(REPORT);
  const sent = await res!.text();
  expect(sent).toContain(member.lastName);
  expect(sent).not.toContain(secret);

  const table = main(page).getByRole("table");
  const rows = table.getByRole("row");
  const row = rows.filter({ hasText: member.lastName });
  await expect(row).toContainText(PHONE);
  await expect(rows.filter({ hasText: prefix })).toHaveCount(60);
  await expect(
    table.getByRole("columnheader", { name: "Name", exact: true }),
  ).toBeVisible();
  await expect(
    table.getByRole("columnheader", { name: field.name }),
  ).toHaveCount(0);
  // The box header counts every row under the column headings.
  const counter = await main(page)
    .getByText(/^[\d,]+ members$/)
    .innerText();
  await expect(rows).toHaveCount(Number(counter.replace(/\D/g, "")) + 1);

  // A wide table scrolls inside its box, never the whole page.
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
  const button = downloadButton(page);
  if (isPhone(page)) {
    const box = (await button.boundingBox())!;
    expect([Math.round(box.width), Math.round(box.height)]).toEqual([36, 36]);
  } else {
    await expect(button).toHaveText("Download CSV");
  }
  await shot(page, testInfo, "member-details-report");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click(button),
  ]);
  const fileName = download.suggestedFilename();
  expect(fileName).toMatch(/^members-\d{4}-\d{2}-\d{2}\.csv$/);
  await expect(page.getByText(`Downloaded ${fileName}.`)).toBeVisible();
  const csv = await readFile(await download.path(), "utf8");
  expect(csv).toContain(member.lastName);
  expect(csv).toContain(PHONE);
  expect(csv).not.toContain(secret);
  expect(csv).not.toContain(field.name);
  await shot(page, testInfo, "member-details-downloaded");

  const audited = await query(
    "select 1 from audit_log where action = 'reports.download-member-details' and actor_member_id = $1",
    [officer.id],
  );
  expect(audited).toHaveLength(1);
});

test("Confirm a member without Download CSVs sees the Member details report with no Download CSV button", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith("view-reports");
  await signIn(context, officer.email);
  await page.goto(REPORT);
  await expect(
    page.getByRole("heading", { name: "Member details", level: 1 }),
  ).toBeVisible();
  await expect(
    main(page).getByRole("row").filter({ hasText: officer.lastName }),
  ).toBeVisible();
  await expect(downloadButton(page)).toHaveCount(0);
  await shot(page, testInfo, "member-details-without-download");
});

test("Confirm a member without View reports can't open Reports or the Member details report", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith("download-csvs");
  const member = await makeMember({ lastName: `Report${tag()}` });
  await signIn(context, officer.email);

  for (const path of [REPORTS, REPORT]) {
    const res = await page.goto(path);
    await expect(page.getByText("You don't have access.")).toBeVisible();
    expect(await res!.text(), path).not.toContain(member.email);
    await expect(
      page.getByRole("link", { name: /^Member details/ }),
    ).toHaveCount(0);
    await expect(downloadButton(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: /behind/i })).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: /^Requirements/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /^Copy (emails|phones)$/ }),
    ).toHaveCount(0);
  }
  await shot(page, testInfo, "member-details-no-permission");
});

// ---------------------------------------------------------------------------
// Member progress
// ---------------------------------------------------------------------------
//
// The page is /reports/progress, with the term in `?term=<slug>` ("fall-2026").
// The tests make their own account types, requirements and members with
// reports-helpers.ts and narrow the table with the search field. They can't
// pin the clock, so they use amounts that read the same on any day of the
// term (1h of 100h is always behind, a minute short of the target is always on
// pace) and never assert what is "needed by now".

// Member progress lists every member of the term and every page load is
// followed by an accessibility scan that grows with the page, so these tests
// get three times the usual time. The shared database holds every earlier
// spec's members too.
const MEMBER_PROGRESS = new RegExp(`${PROGRESS}(\\?.*)?$`);
const NO_PERMISSION = "You don't have access.";

test("Confirm an officer opens Member progress from Reports and sees every member who owes a requirement this term with their progress on each requirement, the most behind first", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const officer = await officerWith("view-reports");
  const s = await progressScene();
  await signIn(context, officer.email);
  await page.goto(REPORTS);
  await click(main(page).getByRole("link", { name: /^Member progress/ }));
  await expect(page).toHaveURL(MEMBER_PROGRESS);
  await expect(main(page).getByRole("table")).toBeVisible();
  await searchField(page).fill(s.t);

  for (const m of [s.behind, s.pace, s.met, s.twice, s.mentee]) {
    await expect(rowOf(page, m)).toHaveCount(1);
  }
  // Nobody who owes nothing, and nobody removed from the chapter.
  for (const m of [s.nothing, s.removed]) {
    await expect(rowOf(page, m)).toHaveCount(0);
  }

  const cell = (m: { lastName: string }, header: string) =>
    cellAt(page, rowOf(page, m), header);
  const has = async (
    m: { lastName: string },
    header: string,
    ...text: string[]
  ) => {
    for (const t of text) {
      await expect(await cell(m, header)).toContainText(t);
    }
  };
  await has(s.behind, s.service.name, "1h of 100h", "Behind");
  await has(s.behind, s.interviews.name, "100 of 100", "Met");
  await has(s.pace, s.service.name, "99h 59m of 100h", "On pace");
  await has(s.met, s.service.name, "Met");
  await has(s.twice, s.service.name, "1h of 100h", "Behind");
  await has(s.twice, s.interviews.name, "1 of 100", "Behind");
  await has(s.mentee, s.mentoring.name, "100h of 100h", "Met");
  // A requirement with no target is just the count.
  await expect(await cell(s.met, s.visits.name)).toHaveText("4");
  // Behind on: how many, and a dash for none.
  await expect(await cell(s.twice, "Behind on")).toHaveText("2");
  await expect(await cell(s.behind, "Behind on")).toHaveText("1");
  await expect(await cell(s.pace, "Behind on")).toContainText("–");
  // A requirement they don't owe.
  const doesNotOwe = `Doesn't owe ${s.service.name}`;
  const none = await cell(s.mentee, s.service.name);
  await expect(
    none.getByLabel(doesNotOwe).or(none.getByText(doesNotOwe)).first(),
  ).toBeAttached();

  // Behind on both comes first, then behind on one, then the rest.
  const lastNames = [s.behind, s.pace, s.met, s.twice].map((m) => m.lastName);
  const seen = await order(page, lastNames);
  expect(seen[0]).toBe(s.twice.lastName);
  expect(seen[1]).toBe(s.behind.lastName);

  // A wide table scrolls inside its box, never the whole page.
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
  await shot(page, testInfo, "member-progress");
});

test("Confirm Owes is a column of Member progress only for an officer who handles money, showing what each member still owes", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const money = await officerWith("view-reports", "manage-dues-and-fees");
  const reader = await officerWith("view-reports");
  const s = await progressScene();
  const treasurer = await makeTreasurer(`Treasurer${s.t}`);
  await arrangeDues(treasurer, s.type.id, "85.00");

  await signIn(context, money.email);
  await openProgress(page, s.t);
  await expect(
    main(page).getByRole("columnheader", { name: "Owes", exact: true }),
  ).toBeVisible();
  await expect(await cellAt(page, rowOf(page, s.behind), "Owes")).toHaveText(
    "$85.00",
  );
  // Another account type, which pays no dues, owes "$0.00".
  await expect(await cellAt(page, rowOf(page, s.mentee), "Owes")).toHaveText(
    "$0.00",
  );
  await shot(page, testInfo, "member-progress-owes");

  await context.clearCookies();
  await signIn(context, reader.email);
  await openProgress(page, s.t);
  await expect(rowOf(page, s.behind)).toHaveCount(1);
  await expect(
    main(page).getByRole("columnheader", { name: "Owes", exact: true }),
  ).toHaveCount(0);
});

test("Confirm the Show and Account type filters narrow Member progress and its count, and Behind keeps every member behind on any requirement", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const officer = await officerWith("view-reports");
  const s = await progressScene();
  await signIn(context, officer.email);
  await openProgress(page, s.t);
  const only = async (...shown: { lastName: string }[]) => {
    for (const m of [s.behind, s.pace, s.met, s.twice, s.mentee]) {
      await expect(rowOf(page, m)).toHaveCount(shown.includes(m) ? 1 : 0);
    }
  };
  await only(s.behind, s.pace, s.met, s.twice, s.mentee);

  await chooseFilter(page, "Show", /^Behind(?: \([\d,]+\))?$/);
  await only(s.behind, s.twice);
  await expect(
    main(page)
      .getByText(/\b2 members\b/)
      .first(),
  ).toBeVisible();
  await shot(page, testInfo, "member-progress-behind");

  await chooseFilter(page, "Show", /^On pace/);
  await only(s.pace);
  await chooseFilter(page, "Show", /^All met/);
  await only(s.met, s.mentee);
  await chooseFilter(page, "Show", /^Everyone/);
  await only(s.behind, s.pace, s.met, s.twice, s.mentee);

  await chooseFilter(page, "Account type", s.other.name);
  await only(s.mentee);
});

test("Confirm Download CSV on Member progress downloads what the table shows with the search and Show filter applied, says its name, and is recorded once without member details", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const officer = await officerWith("view-reports", "download-csvs");
  const s = await progressScene();
  await signIn(context, officer.email);
  await openProgress(page, s.t);
  await chooseFilter(page, "Show", /^Behind(?: \([\d,]+\))?$/);
  await expect(rowOf(page, s.pace)).toHaveCount(0);

  const button = downloadButton(page);
  if (isPhone(page)) {
    const box = (await button.boundingBox())!;
    expect([Math.round(box.width), Math.round(box.height)]).toEqual([36, 36]);
  } else {
    await expect(button).toHaveText("Download CSV");
  }
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click(button),
  ]);
  const fileName = `member-progress-${THIS_SLUG}.csv`;
  expect(download.suggestedFilename()).toBe(fileName);
  await expect(page.getByText(`Downloaded ${fileName}.`)).toBeVisible();
  await shot(page, testInfo, "member-progress-downloaded");

  const f = await readCsv(download);
  expect(f.header.slice(0, 2)).toEqual(["Member", "Behind on"]);
  for (const name of [
    s.service.name,
    s.interviews.name,
    s.visits.name,
    s.mentoring.name,
  ]) {
    expect(f.header).toContain(name);
  }
  expect(f.header).toContain("Account type");
  expect(f.header).not.toContain("Owes");
  const behind = f.row(s.behind.lastName)!;
  expect(behind["Behind on"]).toBe("1");
  expect(behind[s.service.name]).toContain("1h of 100h");
  expect(behind[s.service.name]).toContain("Behind");
  expect(f.row(s.twice.lastName)!["Behind on"]).toBe("2");
  // What the filter and the search left out is not in the file, nor is anyone
  // who owes nothing or was removed.
  for (const m of [s.pace, s.met, s.mentee, s.nothing, s.removed]) {
    expect(f.row(m.lastName), m.lastName).toBeUndefined();
  }

  const audited = await auditedDownloads(
    "reports.download-progress",
    officer.id,
  );
  expect(audited).toHaveLength(1);
  expect(audited[0]).not.toContain(s.t);
});

test("Confirm Member progress opens for a term named in the address, and its download is named for that term", async ({
  context,
  page,
}) => {
  test.slow();
  const officer = await officerWith("view-reports", "download-csvs");
  const t = tag();
  const type = await makeAccountType(`Earlier type ${t}`);
  const requirement = await makeRequirement(
    `Earlier ${t}`,
    "hours",
    [[type.id, 6000]],
    LAST_TERM,
  );
  const member = await makeMember({
    lastName: `Earlier${t}`,
    typeId: type.id,
    termId: LAST_TERM,
  });
  await addCredit(requirement.id, member.id, 60, LAST_TERM);
  await signIn(context, officer.email);

  await openProgress(page, t, LAST_SLUG);
  await expect(rowOf(page, member)).toHaveCount(1);
  await expect(
    await cellAt(page, rowOf(page, member), requirement.name),
  ).toContainText("1h of 100h");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click(downloadButton(page)),
  ]);
  expect(download.suggestedFilename()).toBe(`member-progress-${LAST_SLUG}.csv`);

  // This term, which they don't owe anything in, doesn't list them.
  await openProgress(page, t);
  await expect(rowOf(page, member)).toHaveCount(0);
});

test("Confirm an officer without Download CSVs sees Member progress with no Download CSV button, and one without View reports can't open it or find it in Reports", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const reader = await officerWith("view-reports");
  const outsider = await officerWith("download-csvs", "manage-dues-and-fees");
  const s = await progressScene();

  await signIn(context, reader.email);
  await openProgress(page, s.t);
  await expect(rowOf(page, s.behind)).toHaveCount(1);
  await expect(downloadButton(page)).toHaveCount(0);
  await shot(page, testInfo, "member-progress-without-download");

  await context.clearCookies();
  await signIn(context, outsider.email);
  for (const path of [REPORTS, PROGRESS]) {
    const res = await page.goto(path);
    await expect(page.getByText(NO_PERMISSION)).toBeVisible();
    expect(await res!.text(), path).not.toContain(s.behind.email);
    await expect(
      page.getByRole("link", { name: /^Member progress/ }),
    ).toHaveCount(0);
    await expect(downloadButton(page)).toHaveCount(0);
  }
  await shot(page, testInfo, "member-progress-no-permission");
});

test("Confirm Copy emails and Copy phones on Member progress copy every member the table lists, with the Show filter applied, and the toast says how many", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const officer = await officerWith("view-reports");
  const s = await progressScene();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(context, officer.email);
  await openProgress(page, s.t);
  await expect(rowOf(page, s.behind)).toHaveCount(1);
  const everyone = [s.behind, s.pace, s.met, s.twice, s.mentee];
  const copyEmails = page.getByRole("button", {
    name: "Copy emails",
    exact: true,
  });
  const copyPhones = page.getByRole("button", {
    name: "Copy phones",
    exact: true,
  });

  const emails = await copyWith(page, copyEmails);
  expect([...emails].sort()).toEqual(everyone.map((m) => m.email).sort());
  await expect(page.getByText("Copied 5 emails.")).toBeVisible();
  const phones = await copyWith(page, copyPhones);
  expect([...phones].sort()).toEqual(everyone.map((m) => m.phone!).sort());
  await expect(page.getByText(/^Copied 5 phone/)).toBeVisible();
  await shot(page, testInfo, "member-progress-copied");

  // Only the members the filter leaves, and the toast counts them.
  await chooseFilter(page, "Show", /^Behind(?: \([\d,]+\))?$/);
  await expect(rowOf(page, s.pace)).toHaveCount(0);
  const behind = await copyWith(page, copyEmails);
  expect([...behind].sort()).toEqual([s.behind.email, s.twice.email].sort());
  await expect(page.getByText("Copied 2 emails.")).toBeVisible();
});

test("Confirm Copy phones on a list where nobody has a phone says No phones to copy and leaves the clipboard as it was", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await officerWith("view-reports");
  const type = await makeAccountType(`Phoneless ${t}`);
  await makeRequirement(`Hours ${t}`, "hours", [[type.id, 60]]);
  const member = await makeMember({
    lastName: `Nophone${t}`,
    typeId: type.id,
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(context, officer.email);
  await openProgress(page, member.lastName);
  await expect(rowOf(page, member)).toHaveCount(1);
  await page.evaluate(() => navigator.clipboard.writeText("already there"));

  await click(page.getByRole("button", { name: "Copy phones", exact: true }));
  await expect(page.getByText("No phones to copy.")).toBeVisible();
  await expect(page.getByText("Couldn't copy. Try again.")).toHaveCount(0);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "already there",
  );
  await shot(page, testInfo, "member-progress-no-phones");
});

test("Confirm Copy emails on Member progress copies every member past a page of the list, not only the rows a screen shows at first", async ({
  context,
  page,
}) => {
  test.slow();
  const officer = await officerWith("view-reports");
  const t = tag();
  const type = await makeAccountType(`Many type ${t}`);
  await makeRequirement(`Service ${t}`, "hours", [[type.id, 6000]]);
  const prefix = `Many${t}`;
  await makeMany(prefix, 60, type.id);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(context, officer.email);
  await openProgress(page, prefix);
  await expect(
    main(page).getByRole("row").filter({ hasText: prefix }),
  ).toHaveCount(60);

  const copied = await copyWith(
    page,
    page.getByRole("button", { name: "Copy emails", exact: true }),
  );

  expect(new Set(copied).size).toBe(60);
  for (const email of copied) {
    expect(email).toMatch(new RegExp(`^${prefix.toLowerCase()}-\\d+@`));
  }
  await expect(page.getByText("Copied 60 emails.")).toBeVisible();
});

// ---------------------------------------------------------------------------
// Members behind, on the Overview tab
// ---------------------------------------------------------------------------
//
// Overview is /reports while the report builder is on. "Members behind" is a
// region named by its heading; each member is a list item holding a link to
// their profile. It lists the whole chapter, and other specs' members are
// behind too, so a test finds only its own rows and never asserts a total.

const whosBehind = (page: Page) =>
  main(page).getByRole("region", { name: /^Members behind/ });
/** The number beside the box's heading: everyone behind. */
async function behindCount(page: Page): Promise<string> {
  const box = whosBehind(page);
  await expect(box).toContainText(/Members behind\s*\d/);
  return (await box.innerText()).match(/Members behind\s*([\d,]+)/)![1]!;
}
const overviewOff = () => !switchOn("report-builder");
const NO_OVERVIEW = "Overview shows only while the report builder is on";

test("Confirm Members behind lists members most requirements behind first, each with a link to their profile, three requirement labels then how many more, and hours waiting to be counted", async ({
  context,
  page,
}, testInfo) => {
  test.skip(overviewOff(), NO_OVERVIEW);
  test.slow();
  const officer = await officerWith("view-reports");
  const t = tag();
  const type = await makeAccountType(`Behind type ${t}`);
  // An hour or nothing of 100 is behind on any day of the term.
  const required = [];
  for (let i = 10; i < 22; i++) {
    required.push(
      await makeRequirement(`Need ${i} ${t}`, "hours", [[type.id, 6000]]),
    );
  }
  // Named so that alphabetical order would put them the other way round.
  const most = await makeMember({ lastName: `Zed${t}`, typeId: type.id });
  const fewer = await makeMember({ lastName: `Abe${t}`, typeId: type.id });
  await addCredit(required[0]!.id, fewer.id, 6000);

  // An event that's over and not closed, which the first one signed up for.
  const db = getDb();
  const [term] = await db
    .select({ startsOn: terms.startsOn })
    .from(terms)
    .where(eq(terms.id, THIS_TERM));
  const startsAt = new Date(`${term!.startsOn}T20:00:00Z`);
  startsAt.setUTCDate(startsAt.getUTCDate() + 1);
  const [event] = await db
    .insert(events)
    .values({
      title: `Ended ${t}`,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3 * 3_600_000),
    })
    .returning({ id: events.id });
  try {
    await db.insert(eventCredits).values({
      eventId: event!.id,
      kind: "attending",
      position: 0,
      requirementId: required[0]!.id,
      amount: 180,
    });
    await db
      .insert(eventSignUps)
      .values({ eventId: event!.id, memberId: most.id });

    await signIn(context, officer.email);
    await page.goto(REPORTS);
    const box = whosBehind(page);
    const row = (m: { lastName: string }) =>
      box.getByRole("listitem").filter({ hasText: m.lastName });

    await expect(row(most)).toContainText(type.name);
    await expect(row(most)).toContainText("Behind on 12");
    await expect(row(most)).toContainText(
      `3h of ${required[0]!.name} waiting to be counted`,
    );
    await expect(row(most).getByText("+9", { exact: true })).toBeVisible();
    await expect(row(fewer)).toContainText("Behind on 11");
    await expect(row(fewer)).not.toContainText("waiting to be counted");
    await expect(row(fewer).getByText("+8", { exact: true })).toBeVisible();
    const labels = await row(fewer).innerText();
    expect(
      required.filter((r) => labels.includes(r.name)),
      "three requirement labels",
    ).toHaveLength(3);

    const first = (await row(most).boundingBox())!;
    const second = (await row(fewer).boundingBox())!;
    expect(first.y).toBeLessThan(second.y);
    await shot(page, testInfo, "whos-behind");

    const link = box.getByRole("link", { name: new RegExp(most.lastName) });
    await expect(link).toHaveAttribute(
      "href",
      new RegExp(`/members/${most.id}$`),
    );
  } finally {
    await db.delete(events).where(eq(events.id, event!.id));
    // So they don't stay at the top of the list for other runs.
    await removeMember(most.id);
    await removeMember(fewer.id);
  }
});

test("Confirm with the page's text at 200% a requirement's name in Members behind shows whole in its label, which stays beside the member's avatar at normal size, and both Copy buttons show whole inside the box", async ({
  context,
  page,
}, testInfo) => {
  test.skip(overviewOff(), NO_OVERVIEW);
  test.skip(isPhone(page), "Sets its own width");
  test.slow();
  const officer = await officerWith("view-reports");
  const t = tag();
  const type = await makeAccountType(`Label type ${t}`);
  // Made first, so it's the first label. Behind on more than other specs'
  // members, so the row is among those the box shows at every width.
  await makeRequirement("Service hours", "hours", [[type.id, 6000]]);
  for (let i = 10; i < 30; i++) {
    await makeRequirement(`Label ${i} ${t}`, "hours", [[type.id, 6000]]);
  }
  // With a phone, so there is someone to copy by email and by phone.
  const member = await makeMember({
    lastName: `Zq${t}`,
    typeId: type.id,
    phone: `555-${t}-Zq`,
  });
  const copyButtonsShowWhole = async (on: Page, at: string) => {
    const box = whosBehind(on);
    for (const name of ["Copy emails", "Copy phones"]) {
      const button = box.getByRole("button", { name, exact: true });
      await expect(button).toBeVisible();
      const edges = await boxOf(box);
      const rect = await boxOf(button);
      expect
        .soft(rect.left, `${at}: "${name}" starts left of the box`)
        .toBeGreaterThanOrEqual(edges.left - 1);
      expect
        .soft(rect.right, `${at}: "${name}" ends right of the box`)
        .toBeLessThanOrEqual(edges.right + 1);
      expect
        .soft(await cutShort(button), `${at}: "${name}" is cut off`)
        .toEqual([]);
      const words = await seen(button, "text");
      expect
        .soft(
          words !== null && inside(words, rect),
          `${at}: "${name}" keeps its words inside the button`,
        )
        .toBe(true);
    }
  };
  try {
    await signIn(context, officer.email);
    for (const width of [390, 768, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(REPORTS);
      const row = whosBehind(page)
        .getByRole("listitem")
        .filter({ hasText: member.lastName });
      const label = row.getByText("Service hours", { exact: true });
      // How much of the name the label is too narrow to show.
      const cutBy = () =>
        label.evaluate((el) => {
          const words = document.createRange();
          words.selectNodeContents(el);
          return (
            words.getBoundingClientRect().width -
            el.getBoundingClientRect().width
          );
        });
      await expect(label).toBeVisible();

      const avatar = (await row
        .getByText("PZ", { exact: true })
        .boundingBox())!;
      const at = (await label.boundingBox())!;
      expect(
        at.x,
        `${width}px, normal size: the label is beside the avatar`,
      ).toBeGreaterThanOrEqual(avatar.x + avatar.width);
      expect(await cutBy(), `${width}px, normal size`).toBeLessThanOrEqual(1);

      await enlarge(page, "page");
      await shot(page, testInfo, `large-text-whos-behind-${width}`);
      expect
        .soft(await cutBy(), `${width}px: "Service hours" is cut off by`)
        .toBeLessThanOrEqual(1);
      await copyButtonsShowWhole(page, `${width}px, page text`);
    }

    const large = await largeTextBrowser("browser", {
      viewport: { width: 390, height: 900 },
    });
    try {
      await signIn(large.context, officer.email);
      const phone = await large.context.newPage();
      await phone.goto(REPORTS);
      await expect(whosBehind(phone)).toBeVisible();
      await enlarge(phone, "browser");
      await shot(phone, testInfo, "large-text-whos-behind-browser-390");
      await copyButtonsShowWhole(phone, "390px, browser text");
    } finally {
      await large.close();
    }
  } finally {
    // So the member doesn't stay at the top of the list for other runs.
    await removeMember(member.id);
  }
});

test("Confirm Members behind shows 8 members, 5 on phones, links to all of them in Member progress, and its Copy buttons copy everyone behind", async ({
  context,
  page,
}, testInfo) => {
  test.skip(overviewOff(), NO_OVERVIEW);
  test.slow();
  const officer = await officerWith("view-reports");
  const t = tag();
  const type = await makeAccountType(`Crowd type ${t}`);
  const service = await makeRequirement(`Service ${t}`, "hours", [
    [type.id, 6000],
  ]);
  const person = (who: string) =>
    makeMember({
      lastName: `${who}${t}`,
      typeId: type.id,
      phone: `555-${t}-${who}`,
      email: `${who.toLowerCase()}-${t}@example.test`,
    });
  const behind = await Promise.all(
    Array.from({ length: 9 }, (_, i) => person(`Late${i}`)),
  );
  const met = await person("Done");
  await addCredit(service.id, met.id, 6000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(context, officer.email);
  await page.goto(REPORTS);
  const box = whosBehind(page);

  const all = box.getByRole("link", {
    name: "See all in Member progress",
    exact: true,
  });
  await expect(all).toBeVisible();
  await expect.poll(() => seenText(all)).toBe("See all");
  const count = await behindCount(page);
  expect(Number(count.replace(/,/g, ""))).toBeGreaterThanOrEqual(9);
  // The box's counter is everyone behind, not only the rows shown.
  await expect(box.getByText(count, { exact: true }).first()).toBeVisible();
  await expect(
    box.getByRole("link").filter({ hasNotText: /^See all/ }),
  ).toHaveCount(isPhone(page) ? 5 : 8);
  await shot(page, testInfo, "whos-behind-capped");

  for (const [name, field] of [
    ["Copy emails", "email"],
    ["Copy phones", "phone"],
  ] as const) {
    const copied = await copyWith(
      page,
      box.getByRole("button", { name, exact: true }),
    );
    for (const m of behind) expect(copied).toContain(m[field]);
    expect(copied).not.toContain(met[field]);
  }
  await expect(page.getByText(/^Copied [\d,]+ phone/)).toBeVisible();

  await click(all);
  await expect(page).toHaveURL(MEMBER_PROGRESS);
  await expect(main(page).getByRole("table")).toBeVisible();
  if (!isPhone(page)) {
    await expect(
      page.getByRole("combobox", { name: "Show", exact: true }),
    ).toContainText(/Behind(?! on)/);
  }
  await searchField(page).fill(t);
  await expect(rowOf(page, behind[0]!)).toHaveCount(1);
  await expect(rowOf(page, met)).toHaveCount(0);
});

test("Confirm Reports stays Custom reports with no Overview tab while the report builder is off", async ({
  context,
  page,
}) => {
  test.skip(
    switchOn("report-builder"),
    "Only for a run that leaves the report builder off",
  );
  const officer = await officerWith("view-reports");
  await signIn(context, officer.email);
  await page.goto(REPORTS);
  await expect(
    main(page).getByText("Ready-made", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Overview" })).toHaveCount(0);
  await expect(whosBehind(page)).toHaveCount(0);
});

test("Confirm a term in the address goes with every tab, and with none the tabs' links are plain", async ({
  context,
  page,
}) => {
  test.skip(overviewOff(), NO_OVERVIEW);
  const officer = await officerWith("view-reports");
  await signIn(context, officer.email);
  const tabs = page.getByRole("navigation", { name: "Reports" });
  const tab = (name: string) => tabs.getByRole("link", { name, exact: true });
  const linked = async (query: string) => {
    for (const [name, path] of [
      ["Overview", "/reports"],
      ["Member progress", PROGRESS],
      ["Custom reports", "/reports/custom"],
    ] as const) {
      await expect(tab(name)).toHaveAttribute("href", `${path}${query}`);
    }
  };
  const query = `?term=${LAST_SLUG}`;

  await page.goto(REPORTS);
  await linked("");

  await page.goto(`${REPORTS}${query}`);
  await linked(query);
  for (const name of ["Custom reports", "Member progress", "Overview"]) {
    await click(tab(name));
    await expect(tab(name)).toHaveAttribute("aria-current", "page");
    await expect(page).toHaveURL((url) => url.search === query);
    await linked(query);
  }
});

test("Confirm moving between terms after See all keeps Behind, the search and the account type", async ({
  context,
  page,
}, testInfo) => {
  test.skip(overviewOff(), NO_OVERVIEW);
  test.slow();
  const officer = await officerWith("view-reports");
  const t = tag();
  const type = await makeAccountType(`Kept type ${t}`);
  const other = await makeAccountType(`Left type ${t}`);
  const service = await makeRequirement(`Service ${t}`, "hours", [
    [type.id, 6000],
    [other.id, 6000],
  ]);
  const earlier = await makeRequirement(
    `Earlier ${t}`,
    "hours",
    [
      [type.id, 6000],
      [other.id, 6000],
    ],
    LAST_TERM,
  );
  const person = (who: string, typeId: string) =>
    makeMember({ lastName: `${who}${t}`, typeId });
  const behind = await person("Behind", type.id);
  const met = await person("Met", type.id);
  const others = await person("Other", other.id);
  // The same three, of the same types, in the term before.
  await getDb()
    .insert(memberAccountTypes)
    .values(
      (
        [
          [behind, type.id],
          [met, type.id],
          [others, other.id],
        ] as const
      ).map(([m, accountTypeId]) => ({
        memberId: m.id,
        termId: LAST_TERM,
        accountTypeId,
      })),
    );
  await addCredit(service.id, met.id, 6000);
  await addCredit(earlier.id, met.id, 6000, LAST_TERM);
  await signIn(context, officer.email);

  await page.goto(`${REPORTS}?term=${THIS_SLUG}`);
  await click(
    whosBehind(page).getByRole("link", {
      name: "See all in Member progress",
      exact: true,
    }),
  );
  await expect(main(page).getByRole("table")).toBeVisible();
  await searchField(page).fill(t);
  await chooseFilter(page, "Account type", new RegExp(`^${type.name}`));
  const filtered = async () => {
    await expect(searchField(page)).toHaveValue(t);
    await expect(rowOf(page, behind)).toHaveCount(1);
    await expect(rowOf(page, met)).toHaveCount(0);
    await expect(rowOf(page, others)).toHaveCount(0);
  };
  await filtered();

  await click(
    page.getByRole("link", {
      name: `Previous term, ${seedTerms.spring2026.name}`,
    }),
  );
  await expect(page).toHaveURL(new RegExp(`term=${LAST_SLUG}`));
  await filtered();
  await shot(page, testInfo, "filters-kept-in-the-term-before");

  await click(
    page.getByRole("link", {
      name: `Next term, ${seedTerms.fall2026.name}`,
    }),
  );
  await expect(page).toHaveURL(new RegExp(`term=${THIS_SLUG}`));
  await filtered();
});

// ---------------------------------------------------------------------------
// The chapter's progress on each requirement, on the Overview tab
// ---------------------------------------------------------------------------
//
// "Requirements" is a region named by its heading, above Members behind; each
// requirement is a list item holding one link to Member progress. A second
// region, named by the term, sums up its members. Other specs' requirements
// and members are in the current term too, so these find only their own rows
// and never assert a chapter-wide total (the totals are checked in a term of
// their own in reports.alone.spec.ts).

const requirementsBox = (page: Page) =>
  main(page).getByRole("region", { name: /^Requirements/ });
const requirementRow = (page: Page, r: { name: string }) =>
  requirementsBox(page).getByRole("listitem").filter({ hasText: r.name });
const termBox = (page: Page, name: string) =>
  main(page).getByRole("region", { name, exact: true });
const says = async (
  row: ReturnType<typeof requirementRow>,
  words: string[],
) => {
  for (const text of words) {
    await expect(row.getByText(text, { exact: true })).toBeVisible();
  }
};
const bar = (row: ReturnType<typeof requirementRow>, name: string) =>
  row.getByRole("img", { name, exact: true });

/** "Week 7 of 16" for a term today falls in, counted in the chapter's time zone. */
async function weekOf(termId: string) {
  const db = getDb();
  const [term] = await db
    .select({ startsOn: terms.startsOn, endsOn: terms.endsOn })
    .from(terms)
    .where(eq(terms.id, termId));
  const { timeZone } = await getChapterSettings(db);
  const days = (to: string) =>
    Math.round((Date.parse(to) - Date.parse(term!.startsOn)) / 86_400_000);
  const number = Math.floor(days(chapterToday(timeZone)) / 7) + 1;
  return `Week ${number} of ${Math.ceil((days(term!.endsOn) + 1) / 7)}`;
}

/** "Ended Fri, May 15" for a term that's over. */
async function endedOn(termId: string) {
  const [term] = await getDb()
    .select({ endsOn: terms.endsOn })
    .from(terms)
    .where(eq(terms.id, termId));
  const day = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${term!.endsOn}T00:00:00Z`));
  return `Ended ${day}`;
}

test("Confirm Overview's Requirements box, above Members behind, gives each requirement in the chapter's order with what the chapter has done, who has met it, is on pace or is behind, and the week of the term", async ({
  context,
  page,
}, testInfo) => {
  test.skip(overviewOff(), NO_OVERVIEW);
  test.slow();
  const officer = await officerWith("view-reports");
  const t = tag();
  const type = await makeAccountType(`Card type ${t}`);
  const service = await makeRequirement(`Service ${t}`, "hours", [
    [type.id, 6000],
  ]);
  const eventsDone = await makeRequirement(`Events ${t}`, "count", [
    [type.id, 1],
  ]);
  const chats = await makeRequirement(`Chats ${t}`, "count", [[type.id, 2]]);
  const meetings = await makeRequirement(`Meetings ${t}`, "percentage", [
    [type.id, 50],
  ]);
  const tallies = await makeRequirement(`Tallies ${t}`, "counter");
  const extra = await makeRequirement(`Extra ${t}`, "hours");
  const turnout = await makeRequirement(`Turnout ${t}`, "percentage");
  const people = await Promise.all(
    Array.from({ length: 9 }, (_, i) =>
      makeMember({ lastName: `Card${i}${t}`, typeId: type.id }),
    ),
  );
  // Service: 3 met, 2 half an hour short (on pace), 4 with an hour (behind).
  for (const [i, m] of people.entries()) {
    await addCredit(service.id, m.id, i < 3 ? 6000 : i < 5 ? 5970 : 60);
    await addCredit(chats.id, m.id, 2);
  }
  await addCredit(eventsDone.id, people[0]!.id, 1);
  await addCredit(tallies.id, people[0]!.id, 40);
  await addCredit(tallies.id, people[1]!.id, 6);
  await addCredit(extra.id, people[0]!.id, 12 * 60);
  // A closed meeting that counts for the percentage requirement nobody owes,
  // with three of them there.
  const db = getDb();
  const [term] = await db
    .select({ startsOn: terms.startsOn })
    .from(terms)
    .where(eq(terms.id, THIS_TERM));
  const startsAt = new Date(`${term!.startsOn}T18:00:00Z`);
  startsAt.setUTCDate(startsAt.getUTCDate() + 1);
  const [meeting] = await db
    .insert(events)
    .values({
      title: `Turnout meeting ${t}`,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 1_800_000),
      closedAt: startsAt,
      closeApprovedAt: startsAt,
    })
    .returning({ id: events.id });

  try {
    await db.insert(eventCredits).values({
      eventId: meeting!.id,
      kind: "attending",
      position: 0,
      requirementId: turnout.id,
      amount: 1,
    });
    await db.insert(eventAttendanceDecisions).values(
      people.slice(0, 3).map((m) => ({
        eventId: meeting!.id,
        memberId: m.id,
        decision: "approved" as const,
      })),
    );

    await signIn(context, officer.email);
    // Read on both sides of the load, in case the week turns at midnight.
    const weekBefore = await weekOf(THIS_TERM);
    await page.goto(REPORTS);
    const box = requirementsBox(page);
    await expect(
      box.getByRole("heading", { name: /^Requirements/ }),
    ).toBeVisible();
    const week = new RegExp(`^(${weekBefore}|${await weekOf(THIS_TERM)})$`);
    await expect(box.getByText(week)).toBeVisible();

    const serviceRow = requirementRow(page, service);
    await says(serviceRow, [
      service.name,
      "503h done",
      "3 met · 2 on pace",
      "4 behind",
    ]);
    await expect(
      bar(
        serviceRow,
        `${service.name}: of 9 members, 3 met, 2 on pace, 4 behind`,
      ),
    ).toBeVisible();
    await says(requirementRow(page, eventsDone), [
      "1 event done",
      "1 met · 0 on pace",
      "8 behind",
    ]);
    await says(requirementRow(page, chats), [
      "18 events done",
      "9 met · 0 on pace",
      "No one behind",
    ]);
    await expect(
      bar(
        requirementRow(page, chats),
        `${chats.name}: of 9 members, 9 met, 0 on pace, 0 behind`,
      ),
    ).toBeVisible();
    // No meeting has been done, and none can have been missed.
    const meetingRow = requirementRow(page, meetings);
    await says(meetingRow, [
      "No events done yet",
      "0 met · 9 on pace",
      "No one behind",
    ]);
    await expect(meetingRow).not.toContainText("average attendance");

    // Nobody owes these: the count alone, and no bar. Attendance is only
    // worked out for those who owe a percentage requirement, so it has no
    // count to give, and a zero would say nobody came.
    for (const [r, words] of [
      [tallies, "46 this term"],
      [extra, "12h this term"],
      [turnout, "No required amount"],
    ] as const) {
      const row = requirementRow(page, r);
      await says(row, [r.name, words]);
      await expect(row.getByRole("img")).toHaveCount(0);
      await expect(row).not.toContainText(/done|behind|on pace/);
      await expect(row.getByRole("link")).toHaveCount(1);
    }

    await expect(requirementRow(page, turnout)).not.toContainText(
      "0 this term",
    );

    const listedRows = await box.getByRole("listitem").allInnerTexts();
    const at = [
      service,
      eventsDone,
      chats,
      meetings,
      tallies,
      extra,
      turnout,
    ].map((r) => listedRows.findIndex((text) => text.includes(r.name)));
    expect(at, "the chapter's order").toEqual([...at].sort((a, b) => a - b));

    const above = (await box.boundingBox())!;
    const below = (await whosBehind(page).boundingBox())!;
    expect(above.y).toBeLessThan(below.y);
    await shot(page, testInfo, "overview-requirements");
  } finally {
    // So they don't fill Members behind for other runs.
    for (const m of people) await removeMember(m.id);
    await db.delete(events).where(eq(events.id, meeting!.id));
  }
});

test("Confirm the term's box on Overview gives Members, On pace and All met with no row for who is behind, which Members behind counts, and the three add up to Members", async ({
  context,
  page,
}, testInfo) => {
  test.skip(overviewOff(), NO_OVERVIEW);
  const officer = await officerWith("view-reports");
  const t = tag();
  const type = await makeAccountType(`Sum type ${t}`);
  await makeRequirement(`Service ${t}`, "hours", [[type.id, 6000]]);
  const member = await makeMember({ lastName: `Sum${t}`, typeId: type.id });

  try {
    await signIn(context, officer.email);
    await page.goto(REPORTS);
    const box = termBox(page, seedTerms.fall2026.name);
    await expect(
      box.getByRole("heading", { name: seedTerms.fall2026.name, exact: true }),
    ).toBeVisible();
    await expect(box).toContainText(/All met\s*[\d,]+/);
    const text = await box.innerText();
    const count = (label: string) => {
      const found = text.match(new RegExp(`${label}\\s*([\\d,]+)`));
      expect(found, `"${label}" with its count in ${text}`).toBeTruthy();
      return Number(found![1]!.replace(/,/g, ""));
    };
    await expect(box).not.toContainText(/behind/i);
    const all = count("Members");
    const behind = Number((await behindCount(page)).replace(/,/g, ""));
    expect(all).toBeGreaterThanOrEqual(1);
    expect(behind).toBeGreaterThanOrEqual(1);
    expect(behind + count("On pace") + count("All met")).toBe(all);
    await shot(page, testInfo, "overview-term-box");
  } finally {
    await removeMember(member.id);
  }
});

test("Confirm a requirement's row on Overview opens Member progress for the same term, sorted by that requirement, least done first", async ({
  context,
  page,
}, testInfo) => {
  test.skip(overviewOff(), NO_OVERVIEW);
  test.slow();
  const officer = await officerWith("view-reports");
  const t = tag();
  const type = await makeAccountType(`Sort type ${t}`);
  const service = await makeRequirement(`Service ${t}`, "hours", [
    [type.id, 6000],
  ]);
  const person = (who: string) =>
    makeMember({ lastName: `${who}${t}`, typeId: type.id });
  // Most behind first, then by name, would be Zed, Abe, Mid.
  const least = await person("Zed");
  const middle = await person("Mid");
  const most = await person("Abe");
  await addCredit(service.id, least.id, 60);
  await addCredit(service.id, middle.id, 5970);
  await addCredit(service.id, most.id, 6000);

  try {
    await signIn(context, officer.email);
    await page.goto(`${REPORTS}?term=${THIS_SLUG}`);
    const row = requirementRow(page, service);
    await expect(row.getByRole("link")).toHaveCount(1);
    await click(row.getByRole("link"));

    await expect(page).toHaveURL(MEMBER_PROGRESS);
    await expect(page).toHaveURL(new RegExp(`term=${THIS_SLUG}`));
    await expect(main(page).getByRole("table")).toBeVisible();
    await expect(
      main(page).getByRole("columnheader", { name: service.name }),
    ).toHaveAttribute("aria-sort", "ascending");
    await searchField(page).fill(t);
    await expect(rowOf(page, most)).toHaveCount(1);
    const names = [most, middle, least].map((m) => m.lastName);
    await expect
      .poll(() => order(page, names))
      .toEqual([least.lastName, middle.lastName, most.lastName]);
    await shot(page, testInfo, "member-progress-sorted-by-requirement");
  } finally {
    await removeMember(least.id);
  }
});

test("Confirm moving to an earlier term shows that term's requirements, members and end date on Overview, and its rows open Member progress for it", async ({
  context,
  page,
}, testInfo) => {
  test.skip(overviewOff(), NO_OVERVIEW);
  test.slow();
  const officer = await officerWith("view-reports");
  const t = tag();
  const type = await makeAccountType(`Past type ${t}`);
  const current = await makeRequirement(`Now ${t}`, "hours", [[type.id, 6000]]);
  const earlier = await makeRequirement(
    `Then ${t}`,
    "hours",
    [[type.id, 6000]],
    LAST_TERM,
  );
  const member = await makeMember({
    lastName: `Past${t}`,
    typeId: type.id,
    termId: LAST_TERM,
  });
  await addCredit(earlier.id, member.id, 60, LAST_TERM);
  await signIn(context, officer.email);
  await page.goto(REPORTS);
  await expect(requirementRow(page, current)).toBeVisible();

  await click(
    page.getByRole("link", {
      name: `Previous term, ${seedTerms.spring2026.name}`,
    }),
  );
  await expect(page).toHaveURL(new RegExp(`term=${LAST_SLUG}`));
  const row = requirementRow(page, earlier);
  await says(row, ["1h done", "0 met · 0 on pace", "1 behind"]);
  await expect(requirementRow(page, current)).toHaveCount(0);
  await expect(
    requirementsBox(page).getByText(await endedOn(LAST_TERM)),
  ).toBeVisible();
  await expect(requirementsBox(page)).not.toContainText(/Week \d+ of \d+/);
  await expect(termBox(page, seedTerms.spring2026.name)).toContainText(
    /Members\s*[1-9]/,
  );
  await expect(whosBehind(page)).toContainText(/Members behind\s*[1-9]/);
  await expect(termBox(page, seedTerms.fall2026.name)).toHaveCount(0);
  await shot(page, testInfo, "overview-earlier-term");

  await click(row.getByRole("link"));
  await expect(page).toHaveURL(MEMBER_PROGRESS);
  await expect(page).toHaveURL(new RegExp(`term=${LAST_SLUG}`));
  await expect(
    main(page).getByRole("columnheader", { name: earlier.name }),
  ).toHaveAttribute("aria-sort", "ascending");
});

test("Confirm with the page's text at 200% a tablet's Overview boxes take the whole width, one under another, with no word split and nothing scrolling sideways", async ({
  context,
  page,
}, testInfo) => {
  test.skip(overviewOff(), NO_OVERVIEW);
  test.slow();
  const officer = await officerWith("view-reports", "edit-member-details");
  await signIn(context, officer.email);
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("/reports");
  const term = main(page).getByRole("region", {
    name: seedTerms.fall2026.name,
    exact: true,
  });
  const profiles = main(page).getByRole("region", { name: /^Profiles/ });
  await expect(term).toBeVisible();
  await expect(profiles).toBeVisible();

  await enlarge(page, "page");
  await shot(page, testInfo, "large-text-overview-boxes");
  // The Profiles box is under Members behind, so each box is measured against
  // the column of its own.
  await expectStackedBoxes(
    page,
    main(page).getByRole("complementary", { name: "Totals", exact: true }),
    [[seedTerms.fall2026.name, term]],
  );
  await expectStackedBoxes(page, profiles.locator(".."), [
    ["Profiles", profiles],
  ]);
});

test("Confirm with the page's text at 200% Overview's Profiles box beside the list on a desktop keeps every word whole", async ({
  context,
  page,
}, testInfo) => {
  test.skip(overviewOff(), NO_OVERVIEW);
  test.skip(isPhone(page), "Sets its own width");
  test.slow();
  const officer = await officerWith("view-reports", "edit-member-details");
  await signIn(context, officer.email);
  for (const width of [1024, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/reports");
    const profiles = main(page).getByRole("region", { name: /^Profiles/ });
    await expect(profiles).toContainText("Missing fields");

    await enlarge(page, "page");
    await shot(page, testInfo, `large-text-profiles-box-${width}`);
    await expectWholeWords(page, [[`Profiles at ${width}px`, profiles]]);
  }
});

test("Confirm Overview's Profiles box beside the list keeps the count of members missing fields beside its name", async ({
  context,
  page,
}, testInfo) => {
  test.skip(overviewOff(), NO_OVERVIEW);
  test.skip(isPhone(page), "The box is beside the list only on a desktop");
  const officer = await officerWith("view-reports", "edit-member-details");
  await signIn(context, officer.email);
  await page.goto("/reports");
  const profiles = main(page).getByRole("region", { name: /^Profiles/ });
  await expect(profiles).toContainText("not counting alumni");

  await shot(page, testInfo, "profiles-box-missing-fields");
  await expectFigureBeside(profiles, "Missing fields");
  expect(await splitWords(profiles), "words split between lines").toEqual([]);
});

test("Confirm on a tablet a totals box on its own takes the whole width, on Overview and on a requirement's page", async ({
  context,
  page,
}, testInfo) => {
  test.skip(overviewOff(), NO_OVERVIEW);
  test.skip(isPhone(page), "Sets its own width");
  test.slow();
  const officer = await officerWith("view-reports", "set-requirements");
  const t = tag();
  const type = await makeAccountType(`Lone box type ${t}`);
  await makeMember({ lastName: `Lonebox${t}`, typeId: type.id });
  const required = await makeRequirement(`Lone ${t}`, "hours", [
    [type.id, 600],
  ]);
  await signIn(context, officer.email);
  await page.setViewportSize({ width: 768, height: 1024 });

  for (const [where, address] of [
    ["Overview", "/reports"],
    ["a requirement's page", `/requirements/${required.id}`],
  ] as const) {
    await page.goto(address);
    const column = main(page).getByRole("complementary", {
      name: "Totals",
      exact: true,
    });
    const box = column.getByRole("region", {
      name: seedTerms.fall2026.name,
      exact: true,
    });
    // The box's rows, so a loading shape isn't measured.
    await expect(box.getByRole("term").first()).toBeVisible();
    await shot(page, testInfo, `lone-totals-box ${where}`);
    const whole = (await column.boundingBox())!.width;
    expect
      .soft(
        whole - (await box.boundingBox())!.width,
        `${where}: the box is short of the whole width by`,
      )
      .toBeLessThanOrEqual(1);
  }
});

test(
  "Confirm Member progress says No results when a search matches nobody",
  { tag: "@desktop" },
  async ({ context, page }) => {
    const t = tag();
    const viewer = await officerWith("view-reports");
    await signIn(context, viewer.email);
    await openProgress(page);
    await searchField(page).fill(`Nobody${t}`);
    await expect(main(page).getByText("No results.")).toBeVisible();
  },
);
