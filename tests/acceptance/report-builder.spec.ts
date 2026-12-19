import { readFile } from "node:fs/promises";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  eventAttendanceDecisions,
  events,
  eventSignUps,
  savedReports,
} from "../../server/db/schema.ts";
import { seedTerms } from "../../server/db/seed.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { officer, tag } from "./closing-helpers";
import { arrangeDues, makeTreasurer } from "./dues-helpers";
import { cleanUpFields, makeField } from "./profile-fields-helpers";
import { addCredit, makeRequirement } from "./reports-helpers";
import {
  LAST_TERM,
  choose,
  makeAccountType,
  makeMember,
} from "./roster-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";

// The report builder (/reports/custom, /reports/new, /reports/<id>) at phone
// and desktop width. What each kind of report holds and who the server refuses
// are covered in report-builder.test.ts.
//
// Names the screens must carry:
// - /reports/custom: "New report", and a region headed "Saved reports" with
//   one list item per report: a link holding its name, "<Kind> · Only you",
//   "<Kind> · Shared by you" or "<Kind> · Shared by <name>", and, for those who
//   may change it, a button "More for <name>" with menu items "Rename…",
//   "Share with report viewers" or "Make private", and "Delete…".
// - The report view: selects "Report on" (Members, Credit, Events, Attendance,
//   Money) and "Term"; a "Columns" button opening a panel of checkboxes named
//   by column ("Email", "Requirement", "Hours", "Event", "Member"); a "Filter"
//   button opening the filter panel with "Add a filter", then "Column",
//   "Condition" and "Value"; filter chips; a table; "Save" or "Save changes" or
//   "Save as a copy"; "Download CSV". On phones the selects, the columns and
//   "Filter" are in a sheet "Report settings" that an "Edit" button opens.
// - The dialog "Save report" ("Save a copy"): "Name", the radios "Only me" and
//   "Everyone with View reports", and "Save report".
// - Charts: a radio group "View" with the radios "Table", "Bar" and "Line".
//   With Bar or Line chosen, the selects "Bars show" or "The line shows" (the
//   number columns, by label) and "For each" (Bar: a text column by label;
//   Line: "<date column>, by week" or "<date column>, by month"; a week starts
//   on Sunday and is named by that day, as "Sep 13").
// - The chart takes the table's place: an element with the role "img", named
//   "<Shows> by <what>, ..." ("Attended by event, 3 events, highest <name>,
//   3"; "Attended by month, ..."), holding the bars or the line and its labels,
//   then a visually hidden table of the same data, the only table on the page.
//
// SHARED STATE: every test makes its own officers, members and reports, with a
// tag in their names, and filters each table to them.

needsDatabase();
test.afterEach(async () => {
  await cleanUpFields();
});

const CUSTOM = "/reports/custom";
const NEW = "/reports/new";
const SAVED_URL = /\/reports\/[0-9a-f]{8}-[0-9a-f-]{27}$/;

const main = (page: Page) => page.getByRole("main");
const rows = (page: Page, text: string) =>
  main(page).getByRole("table").getByRole("row").filter({ hasText: text });
const columnHeader = (page: Page, name: string) =>
  main(page).getByRole("columnheader", { name: new RegExp(`^${name}`) });

/** Closes whatever panels and sheets are open over the report. */
async function closePanels(page: Page) {
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 500 });
  }).toPass();
}

/** Where "Report on" and "Term" are: the page, or the sheet on a phone. */
async function openSettings(page: Page) {
  if (!isPhone(page)) return;
  await click(page.getByRole("button", { name: "Edit", exact: true }));
  await expect(
    page.getByRole("dialog", { name: "Report settings" }),
  ).toBeVisible();
}

async function pickSetting(
  page: Page,
  field: "Report on" | "Term",
  option: string,
) {
  await openSettings(page);
  await choose(page, field, option);
  if (isPhone(page)) await closePanels(page);
}

async function showColumns(page: Page, ...names: string[]) {
  let panel: Locator;
  if (isPhone(page)) {
    await openSettings(page);
    panel = page.getByRole("dialog", { name: "Report settings" });
  } else {
    await click(page.getByRole("button", { name: /^Columns/ }));
    panel = page.getByRole("dialog");
  }
  for (const name of names) {
    await panel.getByRole("checkbox", { name, exact: true }).check();
  }
  await closePanels(page);
}

/** Adds the filter "<column> contains <value>". */
async function addFilter(page: Page, column: string, value: string) {
  await openSettings(page);
  await click(page.getByRole("button", { name: /^Filter/ }));
  await click(page.getByRole("button", { name: "Add a filter" }));
  await choose(page, "Column", column);
  await choose(page, "Condition", "contains");
  await page.getByRole("textbox", { name: "Value" }).fill(value);
  await closePanels(page);
}

/** A report saved through the action, as `by`; returns its id. */
async function savedReport(
  by: { id: string },
  report: {
    name: string;
    search: string;
    shared?: boolean;
    columns?: string[];
    /** Anything else about the definition, over the members defaults. */
    more?: Record<string, unknown>;
  },
) {
  const actions: Record<string, unknown> = await import(
    /* @vite-ignore */ "../../server/actions/reports.ts"
  );
  const saveReport = actions.saveReport as (
    ...args: unknown[]
  ) => Promise<{ ok: boolean; data: { id: string } }>;
  const before = process.env.APP_SWITCHES;
  process.env.APP_SWITCHES = "on";
  try {
    const r = await saveReport(
      getDb(),
      { memberId: by.id },
      {
        name: report.name,
        subject: "members",
        term: "current",
        columns: report.columns ?? ["name", "email"],
        filters: {
          rows: [
            { column: "name", condition: "contains", value: report.search },
          ],
        },
        view: "table",
        shared: report.shared ?? false,
        ...report.more,
      },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id;
  } finally {
    if (before === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = before;
  }
}

const savedBox = (page: Page) =>
  main(page).getByRole("region", { name: /^Saved reports/ });
const savedRow = (page: Page, name: string) =>
  savedBox(page).getByRole("listitem").filter({ hasText: name });
const moreFor = (page: Page, name: string) =>
  page.getByRole("button", { name: `More for ${name}`, exact: true });

async function menu(page: Page, report: string, item: string | RegExp) {
  await click(moreFor(page, report));
  await click(page.getByRole("menuitem", { name: item }));
}

async function signInAs(context: BrowserContext, email: string) {
  await context.clearCookies();
  await signIn(context, email);
}

test("Confirm an officer with View reports starts a new report from Custom reports, picks columns and a filter, and sees a table", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const viewer = await officer(`View${t}`, "view-reports");
  await makeMember({ lastName: `Shown${t}`, phone: `555-${t}` });
  await signIn(context, viewer.email);

  await page.goto("/reports");
  await click(page.getByRole("link", { name: "Custom reports" }));
  await expect(page).toHaveURL(new RegExp(`${CUSTOM}$`));
  await click(control(page, "New report"));
  await expect(page).toHaveURL(new RegExp(`${NEW}$`));
  await expect(page.getByRole("heading", { name: "New report" })).toBeVisible();

  await pickSetting(page, "Report on", "Members");
  await showColumns(page, "Email", "Phone");
  await addFilter(page, "Name", `Shown${t}`);
  await expect(columnHeader(page, "Name")).toBeVisible();
  await expect(columnHeader(page, "Email")).toBeVisible();
  await expect(columnHeader(page, "Phone")).toBeVisible();
  await expect(rows(page, `555-${t}`)).toHaveCount(1);
  await expect(rows(page, `View${t}`)).toHaveCount(0);
  await expect(main(page).getByText("1 row", { exact: true })).toBeVisible();
  const chip = page.getByRole("button", {
    name: /(, remove$)|(^Remove filter)/,
  });
  await expect(chip).toContainText(`Shown${t}`);
  if (isPhone(page)) {
    // The settings collapse into one line, so the table gets the screen.
    await expect(
      main(page).getByText(/Members.*\d+ columns.*1 filter/),
    ).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Report on" })).toHaveCount(
      0,
    );
  }
  await shot(page, testInfo, "new members report");

  await click(chip);
  await addFilter(page, "Name", `Nobody${t}`);
  await expect(
    main(page).getByText("Nothing matches these filters."),
  ).toBeVisible();
});

test("Confirm a report can be about credit, events, attendance or money, for a chosen term", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await officer(
    `Money${t}`,
    "view-reports",
    "manage-dues-and-fees",
  );
  const member = await makeMember({ lastName: `Sub${t}` });
  const now = await makeRequirement(`Now ${t}`, "hours");
  const before = await makeRequirement(`Before ${t}`, "hours", [], LAST_TERM);
  await addCredit(now.id, member.id, 120);
  await addCredit(before.id, member.id, 60, LAST_TERM);
  const startsAt = new Date(`${seedTerms.fall2026.startsOn}T19:00:00Z`);
  const [event] = await getDb()
    .insert(events)
    .values({
      title: `Built ${t}`,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3_600_000),
      closedAt: startsAt,
      closeApprovedAt: startsAt,
    })
    .returning({ id: events.id });
  await getDb()
    .insert(eventSignUps)
    .values({ eventId: event!.id, memberId: member.id });
  await getDb()
    .insert(eventAttendanceDecisions)
    .values({ eventId: event!.id, memberId: member.id, decision: "approved" });
  await signIn(context, treasurer.email);

  await page.goto(NEW);
  await pickSetting(page, "Report on", "Credit");
  await showColumns(page, "Member", "Requirement", "Hours");
  await addFilter(page, "Member", `Sub${t}`);
  await expect(columnHeader(page, "Hours")).toBeVisible();
  await expect(rows(page, `Now ${t}`)).toHaveCount(1);
  await expect(rows(page, `Before ${t}`)).toHaveCount(0);
  await pickSetting(page, "Term", "All terms");
  await expect(rows(page, `Before ${t}`)).toHaveCount(1);
  await expect(rows(page, `Now ${t}`)).toHaveCount(1);
  await shot(page, testInfo, "credit report");

  /** Starts over on another kind of thing, after HQ asks. */
  const startOver = async (kind: string) => {
    // Not pickSetting: on a phone it closes every dialog, the question too.
    await openSettings(page);
    await choose(page, "Report on", kind);
    const confirm = page
      .getByRole("alertdialog")
      .or(page.getByRole("dialog", { name: `Start over with ${kind}?` }));
    await expect(confirm).toContainText(
      "Your columns and filters are cleared.",
    );
    await click(confirm.getByRole("button", { name: "Start over" }));
    await expect(confirm).toBeHidden();
    if (isPhone(page)) await closePanels(page);
  };

  await startOver("Events");
  await showColumns(page, "Event");
  await addFilter(page, "Event", t);
  await expect(columnHeader(page, "Event")).toBeVisible();
  await expect(rows(page, `Built ${t}`)).toHaveCount(1);

  await startOver("Attendance");
  await showColumns(page, "Member", "Event", "Attendance");
  await addFilter(page, "Member", `Sub${t}`);
  await expect(rows(page, `Built ${t}`)).toContainText("Attended");

  await startOver("Money");
  await showColumns(page, "Member", "Owes");
  await addFilter(page, "Member", `Sub${t}`);
  await expect(rows(page, `Sub${t}`)).toContainText("$0.00");
});

test("Confirm saving asks for a name and private or shared, starting on Only me, and the saved report opens again with current data", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const viewer = await officer(`View${t}`, "view-reports");
  await makeMember({ lastName: `First${t}x` });
  await signIn(context, viewer.email);
  await page.goto(NEW);
  await pickSetting(page, "Report on", "Members");
  await showColumns(page, "Email");
  await addFilter(page, "Name", `${t}x`);
  await expect(rows(page, `${t}x`)).toHaveCount(1);

  await click(page.getByRole("button", { name: "Save", exact: true }));
  const dialog = page.getByRole("dialog", { name: "Save report" });
  const name = dialog.getByRole("textbox", { name: "Name" });
  await expect(name).toHaveValue(/^Members, /);
  await expect(dialog.getByRole("radio", { name: "Only me" })).toBeChecked();
  await expect(
    dialog.getByRole("radio", { name: "Everyone with View reports" }),
  ).not.toBeChecked();
  await name.fill(`Kept ${t}`);
  await shot(page, testInfo, "save report dialog");
  await click(dialog.getByRole("button", { name: "Save report" }));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(SAVED_URL);
  const address = page.url();
  await expect(page.getByRole("heading", { name: `Kept ${t}` })).toBeVisible();
  await expect(main(page).getByText("Only you")).toBeVisible();

  await makeMember({ lastName: `Later${t}x` });
  await page.goto(CUSTOM);
  await expect(savedRow(page, `Kept ${t}`)).toContainText("Members · Only you");
  await click(
    savedRow(page, `Kept ${t}`).getByRole("link", { name: `Kept ${t}` }),
  );
  await expect(page).toHaveURL(address);
  await expect(columnHeader(page, "Email")).toBeVisible();
  await expect(rows(page, `${t}x`)).toHaveCount(2);
  await expect(
    page.getByRole("button", { name: "Save changes" }),
  ).toBeVisible();
  await shot(page, testInfo, "saved report reopened");
});

test("Confirm a shared report is listed for others with View reports, who can only save a copy, while a private one is not", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const saver = await officer(`Saver${t}`, "view-reports");
  const other = await officer(`Other${t}`, "view-reports");
  await savedReport(saver, {
    name: `Shared ${t}`,
    search: `Saver${t}`,
    shared: true,
  });
  await savedReport(saver, { name: `Private ${t}`, search: `Saver${t}` });
  await signIn(context, other.email);

  await page.goto(CUSTOM);
  await expect(savedRow(page, `Shared ${t}`)).toContainText(
    `Members · Shared by Pat Saver${t}`,
  );
  await expect(page.getByText(`Private ${t}`)).toHaveCount(0);
  await expect(moreFor(page, `Shared ${t}`)).toHaveCount(0);
  await shot(page, testInfo, "shared report listed");

  await click(
    savedRow(page, `Shared ${t}`).getByRole("link", { name: `Shared ${t}` }),
  );
  await expect(page).toHaveURL(SAVED_URL);
  const original = page.url();
  await expect(rows(page, `Saver${t}`)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(
    0,
  );
  await click(page.getByRole("button", { name: "Save as a copy" }));
  const dialog = page.getByRole("dialog", { name: "Save a copy" });
  await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue(
    `Shared ${t} (copy)`,
  );
  await expect(dialog.getByRole("radio", { name: "Only me" })).toBeChecked();
  await click(dialog.getByRole("button", { name: "Save report" }));
  await expect(
    page.getByRole("heading", { name: `Shared ${t} (copy)` }),
  ).toBeVisible();
  await expect(page).not.toHaveURL(original);
});

test("Confirm the saver can rename a report, share it, make it private again and delete it", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const saver = await officer(`Saver${t}`, "view-reports");
  const id = await savedReport(saver, {
    name: `Mine ${t}`,
    search: `Saver${t}`,
  });
  const stored = async () =>
    (
      await getDb().select().from(savedReports).where(eq(savedReports.id, id))
    )[0];
  await signIn(context, saver.email);
  await page.goto(CUSTOM);

  await menu(page, `Mine ${t}`, /^Rename/);
  const rename = page.getByRole("dialog", { name: "Rename report" });
  const name = rename.getByRole("textbox", { name: "Name" });
  await expect(name).toHaveValue(`Mine ${t}`);
  await name.fill("");
  await click(rename.getByRole("button", { name: "Rename" }));
  await expect(rename.getByText("Enter a name for the report.")).toBeVisible();
  await name.fill(`Renamed ${t}`);
  await click(rename.getByRole("button", { name: "Rename" }));
  await expect(page.getByText("Renamed.", { exact: true })).toBeVisible();
  await expect(savedRow(page, `Renamed ${t}`)).toBeVisible();

  await menu(page, `Renamed ${t}`, "Share with report viewers");
  await expect(
    page.getByText("Shared. Everyone with View reports can see it."),
  ).toBeVisible();
  await expect(savedRow(page, `Renamed ${t}`)).toContainText("Shared by you");
  await expect.poll(async () => (await stored())?.shared).toBe(true);

  await menu(page, `Renamed ${t}`, "Make private");
  await expect(page.getByText("Only you can see it now.")).toBeVisible();
  await expect(savedRow(page, `Renamed ${t}`)).toContainText("Only you");
  await expect.poll(async () => (await stored())?.shared).toBe(false);

  await menu(page, `Renamed ${t}`, /^Delete/);
  const confirm = page
    .getByRole("alertdialog")
    .or(page.getByRole("dialog", { name: `Delete Renamed ${t}?` }));
  await expect(confirm).toContainText("This can't be undone.");
  await shot(page, testInfo, "delete saved report");
  await click(confirm.getByRole("button", { name: "Delete report" }));
  await expect(confirm).toBeHidden();
  await expect(page.getByText("Report deleted.")).toBeVisible();
  await expect(savedRow(page, `Renamed ${t}`)).toHaveCount(0);
  expect(await stored()).toBeUndefined();
});

test("Confirm an admin can delete someone else's shared report and never sees their private one", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const saver = await officer(`Saver${t}`, "view-reports");
  await savedReport(saver, {
    name: `Theirs ${t}`,
    search: `Saver${t}`,
    shared: true,
  });
  await savedReport(saver, { name: `Secret ${t}`, search: `Saver${t}` });
  await signIn(context, SEEDED.admin);
  await page.goto(CUSTOM);

  await expect(savedRow(page, `Theirs ${t}`)).toBeVisible();
  await expect(page.getByText(`Secret ${t}`)).toHaveCount(0);
  await menu(page, `Theirs ${t}`, /^Delete/);
  const confirm = page
    .getByRole("alertdialog")
    .or(page.getByRole("dialog", { name: `Delete Theirs ${t}?` }));
  await expect(confirm).toContainText(
    `Pat Saver${t} saved it, and everyone with View reports loses it. This can't be undone.`,
  );
  await shot(page, testInfo, "admin deletes a shared report");
  await click(confirm.getByRole("button", { name: "Delete report" }));
  await expect(confirm).toBeHidden();
  await expect(savedRow(page, `Theirs ${t}`)).toHaveCount(0);
});

test("Confirm a report downloads as a CSV of its columns and filters, and only with Download CSVs", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const saver = await officer(`Down${t}`, "view-reports", "download-csvs");
  const plain = await officer(`Plain${t}`, "view-reports");
  await makeMember({ lastName: `Row${t}`, email: `row-${t}@example.test` });
  const id = await savedReport(saver, {
    name: `File ${t}`,
    search: `Row${t}`,
    shared: true,
  });
  await signIn(context, saver.email);
  await page.goto(`/reports/${id}`);
  await expect(rows(page, `Row${t}`)).toHaveCount(1);

  const { timeZone } = await getChapterSettings(getDb());
  const file = `members-${chapterToday(timeZone)}.csv`;
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click(page.getByRole("button", { name: "Download CSV", exact: true })),
  ]);
  expect(download.suggestedFilename()).toBe(file);
  await expect(page.getByText(`Downloaded ${file}.`)).toBeVisible();
  const csv = await readFile(await download.path(), "utf8");
  expect(csv).toContain("Email");
  expect(csv).toContain(`row-${t}@example.test`);
  expect(csv).not.toContain(`Plain${t}`);
  await shot(page, testInfo, "report downloaded");

  await signInAs(context, plain.email);
  await page.goto(`/reports/${id}`);
  await expect(rows(page, `Row${t}`)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Download CSV" })).toHaveCount(
    0,
  );
});

test("Confirm columns an officer may not see are not offered, and a shared report opens without them", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const field = await makeField("Private", { visibility: "private" });
  const roster = await officer(
    `Roster${t}`,
    "view-reports",
    "manage-the-roster",
  );
  const viewer = await officer(`View${t}`, "view-reports");
  const id = await savedReport(roster, {
    name: `With private ${t}`,
    search: `View${t}`,
    shared: true,
    columns: ["name", "email", field.id],
  });
  const panel = async () => {
    if (isPhone(page)) await openSettings(page);
    else await click(page.getByRole("button", { name: /^Columns/ }));
    const open = page.getByRole("dialog");
    await expect(
      open.getByRole("checkbox", { name: "Email", exact: true }),
    ).toBeVisible();
    return open.getByRole("checkbox", { name: field.name, exact: true });
  };

  await signIn(context, roster.email);
  await page.goto(NEW);
  await pickSetting(page, "Report on", "Members");
  await expect(await panel()).toBeVisible();

  await signInAs(context, viewer.email);
  await page.goto(NEW);
  await pickSetting(page, "Report on", "Members");
  await expect(await panel()).toHaveCount(0);
  await closePanels(page);

  await page.goto(`/reports/${id}`);
  await expect(rows(page, `View${t}`)).toHaveCount(1);
  await expect(columnHeader(page, "Email")).toBeVisible();
  await expect(columnHeader(page, field.name)).toHaveCount(0);
  await expect(
    main(page).getByText("1 column is left out because you can't see it."),
  ).toBeVisible();
  await shot(page, testInfo, "private column left out");
});

test("Confirm a member without View reports is refused the report builder and saved reports", async ({
  context,
  page,
}) => {
  const t = tag();
  const saver = await officer(`Saver${t}`, "view-reports");
  const id = await savedReport(saver, {
    name: `Hidden ${t}`,
    search: `Saver${t}`,
    shared: true,
  });
  const member = await officer(`Plain${t}`, "download-csvs");
  await signIn(context, member.email);
  for (const path of [CUSTOM, NEW, `/reports/${id}`]) {
    await page.goto(path);
    await expect(
      main(page).getByText("You don't have permission to see this."),
    ).toBeVisible();
    await expect(page.getByText(`Hidden ${t}`)).toHaveCount(0);
  }
});

test("Confirm Reports pages are titled Reports, with tabs for Member progress and Custom reports", async ({
  context,
  page,
}, testInfo) => {
  const viewer = await officer(`View${tag()}`, "view-reports");
  await signIn(context, viewer.email);
  const title = page.getByRole("heading", { name: "Reports", level: 1 });
  // One link each: Member progress is a tab, no longer a ready-made row too.
  const progress = page.getByRole("link", { name: /^Member progress/ });
  const custom = page.getByRole("link", { name: "Custom reports" });

  await page.goto("/reports");
  await expect(title).toBeVisible();
  await expect(progress).toHaveCount(1);
  await expect(progress).toHaveAttribute("href", "/reports/progress");
  await expect(custom).toHaveAttribute("href", CUSTOM);

  await click(progress);
  await expect(page).toHaveURL(/\/reports\/progress$/);
  await expect(title).toBeVisible();
  await shot(page, testInfo, "member progress tab");

  await click(custom);
  await expect(page).toHaveURL(new RegExp(`${CUSTOM}$`));
  await expect(title).toBeVisible();
  await expect(progress).toBeVisible();
});

/** Picks in the newest filter row, after any the report already has. */
async function chooseLast(page: Page, field: string, option: string) {
  const box = page.getByRole("combobox", { name: field }).last();
  if ((await box.evaluate((el) => el.tagName)) === "SELECT") {
    await box.selectOption({ label: option });
    return;
  }
  await click(box);
  await click(page.getByRole("option", { name: option, exact: true }));
}

test("Confirm the ready-made Who owes what and Member details open in the report view, to save as a copy", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await officer(
    `Treas${t}`,
    "view-reports",
    "manage-dues-and-fees",
  );
  const type = await makeAccountType(`Owing type ${t}`);
  await arrangeDues(await makeTreasurer(`Setter${t}`), type.id, "85.00");
  await makeMember({ lastName: `Owing${t}`, typeId: type.id });
  await makeMember({ lastName: `Paid${t}` });
  await signIn(context, treasurer.email);

  /** Opens a ready-made row and checks the copy it offers to save. */
  const openReady = async (name: string) => {
    await page.goto("/reports");
    await click(main(page).getByRole("link", { name: new RegExp(`^${name}`) }));
    await expect(page).toHaveURL(/\/reports\/new\?ready=/);
    await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
    await click(page.getByRole("button", { name: "Save as a copy" }));
    const dialog = page.getByRole("dialog", { name: "Save a copy" });
    await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue(
      `${name} (copy)`,
    );
    await closePanels(page);
  };

  await openReady("Who owes what");
  await openSettings(page);
  await click(page.getByRole("button", { name: /^Filter/ }));
  await click(page.getByRole("button", { name: "Add a filter" }));
  await chooseLast(page, "Column", "Member");
  await chooseLast(page, "Condition", "contains");
  await page.getByRole("textbox", { name: "Value" }).last().fill(t);
  await closePanels(page);
  await expect(rows(page, `Owing${t}`)).toContainText("$85.00");
  await expect(rows(page, `Paid${t}`)).toHaveCount(0);
  await shot(page, testInfo, "who owes what in the report view");

  await openReady("Member details");
});

test("Confirm someone who can't see money has no ready-made Who owes what", async ({
  context,
  page,
}) => {
  const viewer = await officer(`View${tag()}`, "view-reports");
  await signIn(context, viewer.email);
  await page.goto("/reports");
  await expect(
    main(page).getByRole("link", { name: /^Member details/ }),
  ).toBeVisible();
  await expect(
    main(page).getByRole("link", { name: /^Who owes what/ }),
  ).toHaveCount(0);
});

test("Confirm a new credit report starts with Member, Requirement, Hours and Count, and a money report offers Next due, Dues and Fees", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await officer(
    `Money${t}`,
    "view-reports",
    "manage-dues-and-fees",
  );
  const member = await makeMember({ lastName: `Cols${t}` });
  const interviews = await makeRequirement(`Interviews ${t}`, "count");
  await addCredit(interviews.id, member.id, 7);
  await signIn(context, treasurer.email);

  await page.goto(NEW);
  await pickSetting(page, "Report on", "Credit");
  for (const name of ["Member", "Requirement", "Hours", "Count"]) {
    await expect(columnHeader(page, name)).toBeVisible();
  }
  await addFilter(page, "Member", `Cols${t}`);
  await expect(rows(page, `Interviews ${t}`)).toContainText("7");
  await shot(page, testInfo, "credit report default columns");

  await page.goto(NEW);
  await pickSetting(page, "Report on", "Money");
  await showColumns(page, "Next due", "Dues", "Fees");
  for (const name of ["Next due", "Dues", "Fees"]) {
    await expect(columnHeader(page, name)).toBeVisible();
  }
});

// Charts.

/**
 * A saved events report (table view) over three of this test's own events:
 * Ay (September 14, 2 attended), Bee (September 16, 3) and Sea (October 5, 1).
 */
async function chartScene(context: BrowserContext) {
  const t = tag();
  const viewer = await officer(`View${t}`, "view-reports");
  const people = [];
  for (const n of [1, 2, 3]) {
    people.push(await makeMember({ lastName: `Came${n}${t}` }));
  }
  for (const [word, date, attended] of [
    ["Ay", "2026-09-14", 2],
    ["Bee", "2026-09-16", 3],
    ["Sea", "2026-10-05", 1],
  ] as const) {
    const startsAt = new Date(`${date}T19:00:00Z`);
    const [event] = await getDb()
      .insert(events)
      .values({
        title: `${word} ${t}`,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3_600_000),
        closedAt: startsAt,
        closeApprovedAt: startsAt,
      })
      .returning({ id: events.id });
    await getDb()
      .insert(eventAttendanceDecisions)
      .values(
        people.slice(0, attended).map((m) => ({
          eventId: event!.id,
          memberId: m.id,
          decision: "approved" as const,
        })),
      );
  }
  const id = await savedReport(viewer, {
    name: `Chart ${t}`,
    search: t,
    columns: ["event", "date", "attended"],
    more: {
      subject: "events",
      filters: {
        rows: [{ column: "event", condition: "contains", value: t }],
      },
    },
  });
  await signIn(context, viewer.email);
  return { t, id };
}

const view = (page: Page, name: "Table" | "Bar" | "Line") =>
  page
    .getByRole("radiogroup", { name: "View" })
    .getByRole("radio", { name, exact: true });
const select = (page: Page, name: string) =>
  page.getByRole("combobox", { name, exact: true });
const chart = (page: Page) =>
  main(page).getByRole("img", { name: /^Attended by / });

async function showBars(page: Page) {
  await click(view(page, "Bar"));
  await choose(page, "Bars show", "Attended");
  await choose(page, "For each", "Event");
}

async function showLine(page: Page, by: "week" | "month") {
  await click(view(page, "Line"));
  await choose(page, "The line shows", "Attended");
  await choose(page, "For each", `Date, by ${by}`);
}

/**
 * The hidden table's value for the row headed by this. It matches the row's
 * header, because a row's whole text runs the header and value together.
 */
const value = (page: Page, row: string | RegExp) =>
  main(page)
    .getByRole("table")
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: row }) })
    .getByRole("cell")
    .last();

/**
 * What a chart draws in one color: the size of every filled shape and every
 * stroked line in it, and each piece of text with its color.
 */
async function drawn(target: Locator, color: string) {
  return target.evaluate((root, color) => {
    const filled: { tag: string; width: number; height: number }[] = [];
    const stroked: string[] = [];
    const texts: { text: string; color: string }[] = [];
    for (const el of [root, ...root.querySelectorAll("*")]) {
      const style = getComputedStyle(el);
      const svg = el instanceof SVGElement;
      const box = el.getBoundingClientRect();
      const fills = svg
        ? el instanceof SVGGeometryElement && style.fill === color
        : style.backgroundColor === color;
      if (fills && box.width > 0 && box.height > 0) {
        filled.push({ tag: el.tagName, width: box.width, height: box.height });
      }
      if (el instanceof SVGGeometryElement && style.stroke === color) {
        stroked.push(el.tagName);
      }
      const own = [...el.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent!.trim())
        .join("");
      if (own && box.width > 0) {
        // SVG text is painted by its fill, other text by its color.
        texts.push({ text: own, color: svg ? style.fill : style.color });
      }
    }
    return { filled, stroked, texts };
  }, color);
}

function contrast(a: string, b: string) {
  const luminance = (color: string) => {
    const [r, g, bl] = color
      .match(/[\d.]+/g)!
      .slice(0, 3)
      .map((v) => {
        const c = Number(v) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high! + 0.05) / (low! + 0.05);
}

test("Confirm a report switches to a bar chart, largest first, and back to the table", async ({
  context,
  page,
}, testInfo) => {
  const { t, id } = await chartScene(context);
  await page.goto(`/reports/${id}`);
  await expect(view(page, "Table")).toBeChecked();
  await expect(rows(page, t)).toHaveCount(3);

  await showBars(page);
  await expect(view(page, "Bar")).toBeChecked();
  await expect(chart(page)).toBeVisible();
  // The data table, with its date, is gone.
  await expect(columnHeader(page, "Date")).toHaveCount(0);
  const text = (await chart(page).textContent())!;
  const at = ["Bee", "Ay", "Sea"].map((word) => text.indexOf(`${word} ${t}`));
  expect(at[0], text).toBeGreaterThanOrEqual(0);
  expect(at[1], text).toBeGreaterThan(at[0]!);
  expect(at[2], text).toBeGreaterThan(at[1]!);
  // One bar per event, as long as its number: 3, 2 and 1.
  const series = await chart(page).evaluate((el) => {
    const probe = el.appendChild(document.createElement("span"));
    probe.style.color = "var(--chart-1)";
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  const widths = (await drawn(chart(page), series)).filled
    .map((b) => b.width)
    .sort((a, b) => b - a);
  expect(widths).toHaveLength(3);
  expect(widths[0]! / widths[2]!).toBeCloseTo(3, 0);
  expect(widths[1]! / widths[2]!).toBeCloseTo(2, 0);
  await shot(page, testInfo, "bar chart");

  await click(view(page, "Table"));
  await expect(rows(page, t)).toHaveCount(3);
  await expect(columnHeader(page, "Date")).toBeVisible();
  await expect(chart(page)).toHaveCount(0);
});

test("Confirm a report switches to a line chart of its numbers by week or by month", async ({
  context,
  page,
}, testInfo) => {
  const { id } = await chartScene(context);
  await page.goto(`/reports/${id}`);

  await showLine(page, "month");
  await expect(view(page, "Line")).toBeChecked();
  await expect(chart(page)).toHaveAccessibleName(/^Attended by month/);
  await expect(value(page, /Sep/)).toHaveText("5");
  await expect(value(page, /Oct/)).toHaveText("1");
  await shot(page, testInfo, "line chart by month");

  await choose(page, "For each", "Date, by week");
  await expect(chart(page)).toHaveAccessibleName(/^Attended by week/);
  await expect(value(page, /Sep 13\b/)).toHaveText("5");
  await expect(value(page, /Oct 4\b/)).toHaveText("1");
  await shot(page, testInfo, "line chart by week");
});

test("Confirm a report with no number column can't be shown as a chart, and says what to add", async ({
  context,
  page,
}, testInfo) => {
  const viewer = await officer(`View${tag()}`, "view-reports");
  await signIn(context, viewer.email);
  await page.goto(NEW);
  await expect(view(page, "Table")).toBeChecked();
  await expect(view(page, "Bar")).toBeDisabled();
  await expect(view(page, "Line")).toBeDisabled();
  await expect(
    main(page).getByText("Add a number column, like Hours, to see a chart."),
  ).toBeVisible();
  await shot(page, testInfo, "no number column");
});

test("Confirm a report saved as a chart opens again as that chart", async ({
  context,
  page,
}, testInfo) => {
  const { id } = await chartScene(context);
  await page.goto(`/reports/${id}`);
  await showLine(page, "week");
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

  await page.goto(`/reports/${id}`);
  await expect(view(page, "Line")).toBeChecked();
  await expect(select(page, "The line shows")).toHaveText("Attended");
  await expect(select(page, "For each")).toHaveText("Date, by week");
  await expect(chart(page)).toHaveAccessibleName(/^Attended by week/);
  await shot(page, testInfo, "saved chart reopened");
});

// The design tokens' values, as the browser computes them.
const TOKENS = {
  light: {
    series: "rgb(9, 105, 218)",
    canvas: "rgb(255, 255, 255)",
    gridline: "rgb(222, 227, 232)",
  },
  dark: {
    series: "rgb(31, 111, 235)",
    canvas: "rgb(13, 17, 23)",
    gridline: "rgb(47, 53, 61)",
  },
};

for (const scheme of ["light", "dark"] as const) {
  test(`Confirm charts in ${scheme} mode use the design's colors, with readable contrast`, async ({
    context,
    page,
  }, testInfo) => {
    const { series, canvas, gridline } = TOKENS[scheme];
    const { id } = await chartScene(context);
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto(`/reports/${id}`);
    // A shape needs 3:1 against what it's on, text 4.5:1.
    expect(contrast(series, canvas)).toBeGreaterThanOrEqual(3);

    /** The background the chart is painted on. */
    const behind = () =>
      chart(page).evaluate((el) => {
        let at: Element | null = el;
        while (at) {
          const color = getComputedStyle(at).backgroundColor;
          if (color !== "rgba(0, 0, 0, 0)") return color;
          at = at.parentElement;
        }
        return "none";
      });
    const readable = (texts: { text: string; color: string }[]) => {
      expect(texts.length).toBeGreaterThan(0);
      for (const { text, color } of texts) {
        expect(color, `"${text}" never takes the series color`).not.toBe(
          series,
        );
        expect(contrast(color, canvas), text).toBeGreaterThanOrEqual(4.5);
      }
    };

    await showBars(page);
    await expect(chart(page)).toBeVisible();
    expect(await behind()).toBe(canvas);
    const bars = await drawn(chart(page), series);
    expect(bars.filled).toHaveLength(3);
    readable(bars.texts);
    await shot(page, testInfo, `bar chart ${scheme}`);

    await showLine(page, "month");
    await expect(chart(page)).toHaveAccessibleName(/^Attended by month/);
    expect(await behind()).toBe(canvas);
    await expect
      .poll(async () => (await drawn(chart(page), series)).stroked.length)
      .toBeGreaterThan(0);
    const line = await drawn(chart(page), series);
    // The dot on the last point.
    expect(line.filled.map((s) => s.tag)).toContain("circle");
    readable(line.texts);
    expect((await drawn(chart(page), gridline)).stroked.length).toBeGreaterThan(
      0,
    );
    await shot(page, testInfo, `line chart ${scheme}`);
  });
}

test("Confirm a screen reader gets a chart's name and its data as a table", async ({
  context,
  page,
}, testInfo) => {
  const { t, id } = await chartScene(context);
  await page.goto(`/reports/${id}`);
  const table = main(page).getByRole("table");
  const header = (name: string) =>
    table.getByRole("columnheader", { name, exact: true });

  await showBars(page);
  await expect(chart(page)).toHaveAccessibleName(
    new RegExp(`^Attended by event, 3 events, highest Bee ${t}, 3`),
  );
  await expect(table).toHaveCount(1);
  await expect(header("Event")).toHaveCount(1);
  await expect(header("Attended")).toHaveCount(1);
  await expect(rows(page, t)).toHaveCount(3);
  await expect(value(page, `Ay ${t}`)).toHaveText("2");
  await expect(value(page, `Bee ${t}`)).toHaveText("3");
  await expect(value(page, `Sea ${t}`)).toHaveText("1");

  await showLine(page, "month");
  await expect(chart(page)).toHaveAccessibleName(/^Attended by month/);
  await expect(table).toHaveCount(1);
  await expect(header("Attended")).toHaveCount(1);
  await expect(value(page, /Sep/)).toHaveText("5");
  await expect(value(page, /Oct/)).toHaveText("1");
  await shot(page, testInfo, "chart with its table");
});
