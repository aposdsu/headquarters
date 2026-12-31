// Acceptance tests for the Profiles tab of Reports, at phone and desktop width.
// Who is listed, the file's contents and the refusals are in
// missing-fields.test.ts (Vitest); what changes a chapter-wide setting is in
// missing-fields.alone.spec.ts.
import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { expect, test } from "../support/test";
import {
  PHONE,
  PROFILES,
  bounce,
  bouncesBox,
  chooseField,
  completeMember,
  fieldId,
  fieldOptions,
  main,
  memberRows,
  memberWithoutPhone,
  missingBox,
  rowFor,
  showAll,
  showAllIn,
} from "./missing-fields-helpers";
import {
  TABLE,
  headers,
  officerWith,
  query,
  row,
} from "./officer-table-helpers";
import { readCsv, removeMember } from "./reports-helpers";
import {
  makeAccountType,
  makeMember,
  searchField,
  tag,
} from "./roster-helpers";
import { click, isPhone, needsDatabase, seenText, shot } from "./shell-helpers";

needsDatabase();

// The lists hold every member of the shared database who is missing something,
// so a page can be long by the time a whole run has added its members.
test.beforeEach(() => {
  test.slow();
});

const VIEWS = ["view-reports", "edit-member-details"] as const;
const tabs = (page: Page) => page.getByRole("navigation", { name: "Reports" });
const profilesTab = (page: Page) =>
  tabs(page).getByRole("link", { name: "Profiles", exact: true });
const profilesBox = (page: Page) =>
  main(page).getByRole("region", { name: /^Profiles/ });
const downloadButton = (page: Page) =>
  page.getByRole("button", { name: "Download CSV", exact: true });
const fix = (box: ReturnType<typeof missingBox>) =>
  box.getByRole("link", { name: "Fix in Membership" });
const chip = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
const filterButton = (page: Page) =>
  page.getByRole("button", { name: /^Filter/ });

test("Confirm an officer with View reports and Edit member details has a Profiles tab, and a Profiles box on Overview that opens it", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    !switchOn("report-builder"),
    "Overview shows only while the report builder is on",
  );
  const officer = await officerWith(...VIEWS);
  const member = await memberWithoutPhone("Boxed");
  await bounce(member.id);
  await signIn(context, officer.email);
  await page.goto("/reports");

  await expect(tabs(page).getByRole("link")).toHaveText([
    "Overview",
    "Member progress",
    "Profiles",
    "Custom reports",
  ]);
  await expect(profilesTab(page)).toHaveAttribute("href", PROFILES);
  const box = profilesBox(page);
  await expect(box).toContainText(/Missing fields\s*[1-9][\d,]*/);
  await expect(box).toContainText(/Email bounces\s*[1-9][\d,]*/);
  await shot(page, testInfo, "profiles-box");

  await click(box.getByRole("link", { name: "View members" }));
  await expect(page).toHaveURL(new RegExp(`${PROFILES}$`));
  await expect(profilesTab(page)).toHaveAttribute("aria-current", "page");
  await expect(missingBox(page)).toBeVisible();
  await expect(bouncesBox(page)).toBeVisible();
});

test("Confirm without Edit member details there is no Profiles tab or box, and the tab's address says you don't have access", async ({
  context,
  page,
}) => {
  const officer = await officerWith("view-reports", "download-csvs");
  await signIn(context, officer.email);
  await page.goto("/reports");
  await expect(
    tabs(page).getByRole("link", { name: "Member progress" }),
  ).toBeVisible();
  await expect(profilesTab(page)).toHaveCount(0);
  await expect(profilesBox(page)).toHaveCount(0);

  await page.goto(PROFILES);
  await expect(main(page).getByText("You don't have access.")).toBeVisible();
  await expect(missingBox(page)).toHaveCount(0);
  await expect(bouncesBox(page)).toHaveCount(0);
  await expect(downloadButton(page)).toHaveCount(0);
});

test("Confirm Missing fields lists each member missing a field the chapter asks for, naming the fields, and not those removed from the chapter", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith(...VIEWS);
  const type = await makeAccountType(`Missing ${tag()}`);
  const missing = await makeMember({
    lastName: `NoPhone${tag()}`,
    birthday: [3, 18],
    typeId: type.id,
    signIn: true,
  });
  await query(
    `update "user" set last_signed_in_at = '2026-10-13T18:00:00Z'
       where id = (select account_id from members where id = $1)`,
    [missing.id],
  );
  const complete = await completeMember("Complete");
  const removed = await memberWithoutPhone("Removed");
  await removeMember(removed.id);
  await signIn(context, officer.email);
  await page.goto(PROFILES);
  const box = missingBox(page);
  await showAll(page, box);

  const found = rowFor(page, box, missing);
  await expect(found).toHaveCount(1);
  await expect(found).toContainText(`Pat ${missing.lastName}`);
  await expect(found.getByRole("link").first()).toHaveAttribute(
    "href",
    /^\/members\/(?!manage)[^?]+/,
  );
  if (isPhone(page)) {
    await expect(found).toContainText(/Missing: (Contact )?phone/i);
  } else {
    expect(await headers(page)).toEqual(
      expect.arrayContaining([
        "Member",
        "Missing",
        "Account type",
        "Last signed in",
      ]),
    );
    await expect(found).toContainText(/phone/i);
    await expect(found).toContainText(type.name);
    await expect(found).toContainText("Oct 13");
  }
  await expect(rowFor(page, box, complete)).toHaveCount(0);
  await expect(rowFor(page, box, removed)).toHaveCount(0);
  await shot(page, testInfo, "missing-fields");
});

test("Confirm Email bounces lists each member whose email bounces with the address and the date it bounced", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith(...VIEWS);
  const type = await makeAccountType(`Bouncing ${tag()}`);
  const bouncing = await completeMember("Bouncing", type.id);
  await bounce(bouncing.id);
  const fine = await completeMember("Fine");
  await signIn(context, officer.email);
  await page.goto(PROFILES);
  const box = bouncesBox(page);
  await showAll(page, box);

  const found = rowFor(page, box, bouncing);
  await expect(found).toContainText(bouncing.email);
  if (isPhone(page)) {
    await expect(found).toContainText("Bounced Oct 13");
  } else {
    await expect(box.getByRole("columnheader")).toHaveText([
      "Member",
      "Email",
      "Bounced",
      "Account type",
    ]);
    await expect(found).toContainText("Oct 13");
    await expect(found).toContainText(type.name);
  }
  await expect(rowFor(page, box, fine)).toHaveCount(0);
  await shot(page, testInfo, "email-bounces");
});

test("Confirm Show starts on Any field with no count, since the count beside the box's title says it, and choosing a field lists only the members missing it", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith(...VIEWS);
  const noPhone = await memberWithoutPhone("Phoneless");
  const noEmail = await makeMember({
    lastName: `Mailless${tag()}`,
    email: null,
    phone: PHONE,
    birthday: [3, 18],
  });
  await signIn(context, officer.email);
  await page.goto(PROFILES);
  const box = missingBox(page);
  const select = box.getByRole("combobox", { name: "Show" });
  await expect(select).toHaveText(/^\s*Any field\s*$/);
  // The box's counter still says how many.
  await expect(box).toContainText(/^\s*Missing fields\s*[\d,]+/);

  const options = await fieldOptions(page);
  expect(options[0]).toBe("Any field");
  const counts = options
    .slice(1)
    .map((o) => Number(o.match(/\(([\d,]+)\)$/)![1]!.replace(/,/g, "")));
  expect(counts).toEqual([...counts].sort((a, b) => b - a));
  expect(Math.min(...counts)).toBeGreaterThan(0);
  // Pronouns are never asked of anyone.
  expect(options.join(" ")).not.toContain("Pronouns");

  await chooseField(page, /^(Contact )?phone \([\d,]+\)$/i);
  await showAll(page, box);
  await expect(rowFor(page, box, noPhone)).toHaveCount(1);
  await expect(rowFor(page, box, noEmail)).toHaveCount(0);
  await shot(page, testInfo, "show-phone");

  await chooseField(page, /^Any field$/);
  await showAll(page, box);
  await expect(rowFor(page, box, noPhone)).toHaveCount(1);
  await expect(rowFor(page, box, noEmail)).toHaveCount(1);
});

test("Confirm each box shows 10 members and Show all as its last row, which shows the rest", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith(...VIEWS);
  const t = tag();
  const made = [];
  for (let i = 0; i < 11; i++) {
    const m = await memberWithoutPhone(`Many${t}x${i}x`);
    await bounce(m.id);
    made.push(m);
  }
  await signIn(context, officer.email);
  await page.goto(PROFILES);

  for (const [box, name] of [
    [missingBox(page), "Missing fields"],
    [bouncesBox(page), "Email bounces"],
  ] as const) {
    await expect(memberRows(page, box)).toHaveCount(10);
    const all = showAllIn(box);
    await expect(all).toBeVisible();
    const counted = new RegExp(`${name}\\s*([\\d,]+)`);
    const total = (await box.innerText()).match(counted)![1]!;
    await expect(all).toHaveAccessibleName(`Show all ${total} in ${name}`);
    await expect.poll(() => seenText(all)).toBe("Show all");
    const n = Number(total.replace(/,/g, ""));
    expect(n).toBeGreaterThanOrEqual(11);
    await expect(box.getByText(total, { exact: true }).first()).toBeVisible();
    await shot(page, testInfo, `ten-of-${n}`);
    await click(all);
    await expect(memberRows(page, box)).toHaveCount(n);
    for (const m of made) await expect(rowFor(page, box, m)).toHaveCount(1);
  }
});

test("Confirm Fix in Membership from Missing fields opens Membership on the members missing any field, until its chip is removed", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith(...VIEWS, "manage-the-roster");
  const t = tag();
  const missing = await makeMember({
    lastName: `Gap${t}`,
    birthday: [3, 18],
  });
  const complete = await makeMember({
    lastName: `Whole${t}`,
    phone: PHONE,
    birthday: [3, 18],
  });
  await signIn(context, officer.email);
  await page.goto(PROFILES);

  const link = fix(missingBox(page));
  await expect(link).toHaveAttribute("href", `${TABLE}?missing=any`);
  await click(link);
  const only = chip(page, "Missing any field, remove");
  await expect(only).toBeVisible();
  await expect(only).toContainText("Missing any field");
  // What the link narrows to isn't one of the filters the button counts.
  await expect(filterButton(page)).toHaveAccessibleName("Filter");
  await searchField(page).fill(t);
  await expect(row(page, `Pat ${missing.lastName}`)).toBeVisible();
  await expect(row(page, `Pat ${complete.lastName}`)).toHaveCount(0);
  await shot(page, testInfo, "membership-missing");

  await click(only);
  await expect(only).toHaveCount(0);
  await expect(row(page, `Pat ${complete.lastName}`)).toBeVisible();
  await expect(row(page, `Pat ${missing.lastName}`)).toBeVisible();
});

test("Confirm with a field chosen in Show, Fix in Membership opens Membership on the members missing that field", async ({
  context,
  page,
}) => {
  const officer = await officerWith(...VIEWS, "manage-the-roster");
  const t = tag();
  const noPhone = await makeMember({
    lastName: `Phoneless${t}`,
    birthday: [3, 18],
  });
  const noEmail = await makeMember({
    lastName: `Mailless${t}`,
    email: null,
    phone: PHONE,
    birthday: [3, 18],
  });
  const phone = await fieldId("phone");
  await signIn(context, officer.email);
  await page.goto(PROFILES);
  await chooseField(page, /^(Contact )?phone \([\d,]+\)$/i);

  const link = fix(missingBox(page));
  await expect(link).toHaveAttribute("href", `${TABLE}?missing=${phone}`);
  await click(link);
  const only = chip(page, /^Missing (contact )?phone, remove$/i);
  await expect(only).toBeVisible();
  await searchField(page).fill(t);
  await expect(row(page, `Pat ${noPhone.lastName}`)).toBeVisible();
  await expect(row(page, `Pat ${noEmail.lastName}`)).toHaveCount(0);

  await click(only);
  await expect(row(page, `Pat ${noEmail.lastName}`)).toBeVisible();
});

test("Confirm Fix in Membership from Email bounces opens Membership on the members whose email bounces", async ({
  context,
  page,
}) => {
  const officer = await officerWith(...VIEWS, "manage-the-roster");
  const t = tag();
  const bouncing = await makeMember({ lastName: `Returned${t}` });
  await bounce(bouncing.id);
  const fine = await makeMember({ lastName: `Fine${t}` });
  await signIn(context, officer.email);
  await page.goto(PROFILES);

  const link = fix(bouncesBox(page));
  await expect(link).toHaveAttribute("href", `${TABLE}?bounces=1`);
  await click(link);
  const only = chip(page, "Email bounces, remove");
  await expect(only).toHaveText("Email bounces");
  // An ordinary filter, so the button counts it, and no status is left out.
  await expect(chip(page, /, remove$/)).toHaveCount(1);
  await expect(filterButton(page)).toHaveAccessibleName(/^Filter\s*1$/);
  await searchField(page).fill(t);
  await expect(row(page, `Pat ${bouncing.lastName}`)).toBeVisible();
  await expect(row(page, `Pat ${fine.lastName}`)).toHaveCount(0);

  await click(only);
  await expect(only).toHaveCount(0);
  await expect(row(page, `Pat ${fine.lastName}`)).toBeVisible();
});

test("Confirm Fix in Membership isn't offered to someone who can't open Membership", async ({
  context,
  page,
}) => {
  const officer = await officerWith(...VIEWS);
  const member = await memberWithoutPhone("Unfixable");
  await bounce(member.id);
  await signIn(context, officer.email);
  await page.goto(PROFILES);
  for (const box of [missingBox(page), bouncesBox(page)]) {
    await expect(memberRows(page, box).first()).toBeVisible();
  }
  await expect(
    page.getByRole("link", { name: "Fix in Membership" }),
  ).toHaveCount(0);
});

test("Confirm Download CSV is there only with Download CSVs, and gives both lists in one file", async ({
  context,
  page,
}, testInfo) => {
  const reader = await officerWith(...VIEWS);
  const officer = await officerWith(...VIEWS, "download-csvs");
  const missing = await memberWithoutPhone("Filed");
  const bouncing = await completeMember("Returned");
  await bounce(bouncing.id);

  await signIn(context, reader.email);
  await page.goto(PROFILES);
  await expect(missingBox(page)).toBeVisible();
  await expect(downloadButton(page)).toHaveCount(0);

  await context.clearCookies();
  await signIn(context, officer.email);
  await page.goto(PROFILES);
  await expect(missingBox(page)).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click(downloadButton(page)),
  ]);
  expect(download.suggestedFilename()).toMatch(
    /^profiles-to-fix-\d{4}-\d{2}-\d{2}\.csv$/,
  );
  const file = await readCsv(download);
  expect(file.header).toEqual([
    "Member",
    "Email",
    "Missing fields",
    "Email bounces",
  ]);
  expect(file.row(missing.lastName)?.["Missing fields"]).toMatch(/phone/i);
  expect(file.row(bouncing.lastName)?.Email).toBe(bouncing.email);
  expect(["", "No", undefined]).not.toContain(
    file.row(bouncing.lastName)?.["Email bounces"],
  );
  await shot(page, testInfo, "downloaded");
  const entries = await query(
    "select 1 from audit_log where actor_member_id = $1",
    [officer.id],
  );
  expect(entries).toHaveLength(1);
});
