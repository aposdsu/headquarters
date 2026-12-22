// Acceptance tests for the member details report's screens. The file's
// contents, field privacy and the refusals are in reports.test.ts (Vitest).
//
// The report lists every member in the e2e database, which other specs add to,
// so these look only for members they made and never assert a total.
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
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
  rowOf,
  searchField,
} from "./reports-helpers";
import { makeAccountType, makeMany, makeMember, tag } from "./roster-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();
test.afterEach(async () => {
  if (process.env.DATABASE_URL) await cleanUpFields();
});

const REPORTS = "/reports";
const REPORT = "/reports/member-details";
const PHONE = "+1 555 010 0000";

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
  await expect(
    main(page).getByText("Ready-made", { exact: true }),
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
    expect([Math.round(box.width), Math.round(box.height)]).toEqual([40, 40]);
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
    await expect(
      page.getByText("You don't have permission to see this."),
    ).toBeVisible();
    expect(await res!.text(), path).not.toContain(member.email);
    await expect(
      page.getByRole("link", { name: /^Member details/ }),
    ).toHaveCount(0);
    await expect(downloadButton(page)).toHaveCount(0);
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
const NO_PERMISSION = "You don't have permission to see this.";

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

test("Confirm the Show and Account type filters narrow Member progress and its count, and Behind on something keeps every member behind on any requirement", async ({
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

  await chooseFilter(page, "Show", /^Behind on something/);
  await only(s.behind, s.twice);
  await expect(
    main(page)
      .getByText(/\b2 members\b/)
      .first(),
  ).toBeVisible();
  await shot(page, testInfo, "member-progress-behind");

  await chooseFilter(page, "Show", /^On pace/);
  await only(s.pace);
  await chooseFilter(page, "Show", /^Met everything/);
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
  await chooseFilter(page, "Show", /^Behind on something/);
  await expect(rowOf(page, s.pace)).toHaveCount(0);

  const button = downloadButton(page);
  if (isPhone(page)) {
    const box = (await button.boundingBox())!;
    expect([Math.round(box.width), Math.round(box.height)]).toEqual([40, 40]);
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
  await chooseFilter(page, "Show", /^Behind on something/);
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
