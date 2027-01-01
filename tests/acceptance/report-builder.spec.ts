import { readFile } from "node:fs/promises";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { changeDues } from "../../server/actions/dues.ts";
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
import {
  answers,
  closeAgain,
  openWithoutScripts,
} from "./first-drawing-helpers";
import { THIS_TERM, arrangeDues, makeTreasurer } from "./dues-helpers";
import {
  NEW,
  SAVED_URL,
  addFilter,
  closePanels,
  columnHeader,
  expectAbout,
  expectUsualCredit,
  main,
  openSettings,
  pickSetting,
  rows,
  savedReport,
  showColumns,
} from "./report-builder-helpers";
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
//   Line: "Week" or "Month", or "Week (<date column>)" and "Month (<date
//   column>)" when the date column isn't just "Date"). A week runs Sunday to
//   Saturday: the axis names it by its Sunday ("Sep 13"), the tooltip, the
//   hidden table and the chart's name give all of it ("Sep 13 – 19").
// - A line under "View" says why Bar or Line can't be chosen.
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
const savedBox = (page: Page) =>
  main(page).getByRole("region", { name: /^Saved reports/ });
const savedRow = (page: Page, name: string) =>
  savedBox(page).getByRole("listitem").filter({ hasText: name });
const moreFor = (page: Page, name: string) =>
  page.getByRole("button", { name: `More for ${name}`, exact: true });

async function menu(page: Page, report: string, item: string | RegExp) {
  await expect(page.getByRole("menu")).toHaveCount(0);
  await click(moreFor(page, report));
  await click(page.getByRole("menu").getByRole("menuitem", { name: item }));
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
  await expect(main(page).getByText("No results.")).toBeVisible();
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
  await showColumns(page, "Member", "Balance due");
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
  await expect(
    dialog.getByRole("radiogroup", { name: "Visibility" }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("radiogroup", { name: "Who can see it" }),
  ).toHaveCount(0);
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

test("Confirm each saved-report change that fails names what it couldn't do", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const saver = await officer(`Saver${t}`, "view-reports");
  const mine = await savedReport(saver, {
    name: `Rename ${t}`,
    search: `Saver${t}`,
  });
  const toShare = await savedReport(saver, {
    name: `Share ${t}`,
    search: `Saver${t}`,
  });
  const shared = await savedReport(saver, {
    name: `Unshare ${t}`,
    search: `Saver${t}`,
    shared: true,
  });
  const toDelete = await savedReport(saver, {
    name: `Gone ${t}`,
    search: `Saver${t}`,
  });
  await signIn(context, saver.email);
  await page.goto(CUSTOM);
  await expect(savedRow(page, `Gone ${t}`)).toBeVisible();
  // Each is gone by the time its button is pressed, so the app answers no.
  // The page reads the list again after every change, so they go one by one.
  const gone = (id: string) =>
    getDb().delete(savedReports).where(eq(savedReports.id, id));
  const said = (words: string) =>
    expect(page.getByText(words, { exact: true }).first()).toBeVisible();

  await menu(page, `Rename ${t}`, /^Rename/);
  const rename = page.getByRole("dialog", { name: "Rename report" });
  await rename.getByRole("textbox", { name: "Name" }).fill(`New ${t}`);
  await gone(mine);
  await click(rename.getByRole("button", { name: "Rename" }));
  await said("Couldn't rename the report. Try again.");
  await click(rename.getByRole("button", { name: "Cancel" }));

  await expect(page.getByRole("menu")).toHaveCount(0);
  await click(moreFor(page, `Share ${t}`));
  await gone(toShare);
  await click(
    page.getByRole("menuitem", { name: "Share with report viewers" }),
  );
  await said("Couldn't share the report. Try again.");

  await expect(page.getByRole("menu")).toHaveCount(0);
  await click(moreFor(page, `Unshare ${t}`));
  await gone(shared);
  await click(page.getByRole("menuitem", { name: "Make private" }));
  await said("Couldn't make the report private. Try again.");

  await menu(page, `Gone ${t}`, /^Delete/);
  const confirm = page
    .getByRole("alertdialog")
    .or(page.getByRole("dialog", { name: `Delete Gone ${t}?` }));
  await gone(toDelete);
  await click(confirm.getByRole("button", { name: "Delete report" }));
  await said("Couldn't delete the report. Try again.");
  await expect(page.getByText("Couldn't change the report.")).toHaveCount(0);
  await shot(page, testInfo, "saved report change failed");
});

test("Confirm renaming a saved report with no answer from the app says to check the connection", async ({
  context,
  page,
}) => {
  const t = tag();
  const saver = await officer(`Saver${t}`, "view-reports");
  await savedReport(saver, { name: `Offline ${t}`, search: `Saver${t}` });
  await signIn(context, saver.email);
  await page.goto(CUSTOM);
  await menu(page, `Offline ${t}`, /^Rename/);
  const rename = page.getByRole("dialog", { name: "Rename report" });
  await rename.getByRole("textbox", { name: "Name" }).fill(`New ${t}`);
  await page.route("**/*", (route) =>
    route.request().method() === "POST" ? route.abort() : route.fallback(),
  );
  await click(rename.getByRole("button", { name: "Rename" }));
  await expect(
    page
      .getByText(
        "Couldn't rename the report. Check your connection and try again.",
        { exact: true },
      )
      .first(),
  ).toBeVisible();
  await page.unroute("**/*");
});

test("Confirm saving a new report with no answer from the app says to check the connection", async ({
  context,
  page,
}) => {
  const t = tag();
  const viewer = await officer(`Offline${t}`, "view-reports");
  await signIn(context, viewer.email);
  await page.goto(NEW);
  await pickSetting(page, "Report on", "Members");
  await click(page.getByRole("button", { name: "Save", exact: true }));
  const dialog = page.getByRole("dialog", { name: "Save report" });
  await dialog.getByRole("textbox", { name: "Name" }).fill(`Offline ${t}`);
  await page.route("**/*", (route) =>
    route.request().method() === "POST" ? route.abort() : route.fallback(),
  );
  await click(dialog.getByRole("button", { name: "Save report" }));
  await expect(
    page
      .getByText(
        "Couldn't save the report. Check your connection and try again.",
        {
          exact: true,
        },
      )
      .first(),
  ).toBeVisible();
  await expect(page).toHaveURL(NEW);
  await page.unroute("**/*");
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

test("Confirm a money report shows the note on changed dues on screen and leaves it out of the CSV, saying so to those who can download", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const downloader = await officer(
    `Down${t}`,
    "view-reports",
    "download-csvs",
    "manage-dues-and-fees",
  );
  const plain = await officer(
    `Plain${t}`,
    "view-reports",
    "manage-dues-and-fees",
  );
  const type = await makeAccountType(`Note type ${t}`);
  const treasurer = await makeTreasurer(`Setter${t}`);
  const member = await makeMember({ lastName: `Noted${t}`, typeId: type.id });
  await arrangeDues(treasurer, type.id, "85.00");
  const note = `Hardship request form ${t}`;
  const changed = await changeDues(
    getDb(),
    { memberId: treasurer.id },
    { memberId: member.id, termId: THIS_TERM, amount: "45.00", note },
  );
  expect(changed.ok, JSON.stringify(changed)).toBe(true);
  const report = (name: string, columns: string[]) =>
    savedReport(downloader, {
      name,
      search: `Noted${t}`,
      shared: true,
      columns,
      more: {
        subject: "money",
        filters: {
          rows: [
            { column: "member", condition: "contains", value: `Noted${t}` },
          ],
        },
      },
    });
  const id = await report(`Notes ${t}`, ["member", "dues-change-note"]);
  const noteOnly = await report(`Note only ${t}`, ["dues-change-note"]);
  const leftOut = main(page).getByText(
    "Dues change note isn't in the CSV, because a file can be forwarded.",
  );
  const noFile = main(page).getByText(
    "There's no CSV for this report. The dues change note stays on screen, because a file can be forwarded.",
  );
  const downloadCsv = page.getByRole("button", {
    name: "Download CSV",
    exact: true,
  });

  await signIn(context, downloader.email);
  await page.goto(`/reports/${id}`);
  await expect(columnHeader(page, "Dues change note")).toBeVisible();
  await expect(rows(page, `Noted${t}`)).toContainText(note);
  await expect(leftOut).toBeVisible();
  await expect(noFile).toHaveCount(0);
  await shot(page, testInfo, "note left out of the CSV");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click(downloadCsv),
  ]);
  const csv = await readFile(await download.path(), "utf8");
  expect(csv).toContain("Member");
  expect(csv).toContain(`Noted${t}`);
  expect(csv).not.toContain("Dues change note");
  expect(csv).not.toContain(note);

  // With the note as the only column there is nothing to put in a file.
  await page.goto(`/reports/${noteOnly}`);
  await expect(rows(page, note)).toHaveCount(1);
  await expect(noFile).toBeVisible();
  await expect(leftOut).toHaveCount(0);
  await expect(downloadCsv).toHaveCount(0);
  await shot(page, testInfo, "no CSV for the note alone");

  // Someone who can't download is told nothing about a file.
  await signInAs(context, plain.email);
  for (const reportId of [id, noteOnly]) {
    await page.goto(`/reports/${reportId}`);
    await expect(rows(page, note)).toHaveCount(1);
    await expect(downloadCsv).toHaveCount(0);
    await expect(leftOut).toHaveCount(0);
    await expect(noFile).toHaveCount(0);
  }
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
    await expect(main(page).getByText("You don't have access.")).toBeVisible();
    await expect(page.getByText(`Hidden ${t}`)).toHaveCount(0);
  }
});

test("Confirm Reports opens on Overview, titled Reports with the term, with tabs for Overview, Member progress and Custom reports", async ({
  context,
  page,
}, testInfo) => {
  const viewer = await officer(`View${tag()}`, "view-reports");
  await signIn(context, viewer.email);
  const title = page.getByRole("heading", { name: "Reports", level: 1 });
  const term = page
    .getByText(seedTerms.fall2026.name, { exact: true })
    .filter({ visible: true })
    .first();
  const tabs = page.getByRole("navigation", { name: "Reports" });
  const overview = tabs.getByRole("link", { name: "Overview" });
  const progress = tabs.getByRole("link", { name: "Member progress" });
  const custom = tabs.getByRole("link", { name: "Custom reports" });
  const whosBehind = main(page).getByRole("region", {
    name: /^Members behind/,
  });
  const readyMade = main(page).getByRole("link", { name: /^Member details/ });

  await page.goto("/reports");
  await expect(title).toBeVisible();
  await expect(term).toBeVisible();
  await expect(tabs.getByRole("link")).toHaveText([
    "Overview",
    "Member progress",
    "Custom reports",
  ]);
  await expect(overview).toHaveAttribute("href", "/reports");
  await expect(overview).toHaveAttribute("aria-current", "page");
  await expect(progress).toHaveAttribute("href", "/reports/progress");
  await expect(custom).toHaveAttribute("href", CUSTOM);
  await expect(whosBehind).toBeVisible();
  await expect(readyMade).toHaveCount(0);
  await shot(page, testInfo, "overview tab");

  await click(progress);
  await expect(page).toHaveURL(/\/reports\/progress$/);
  await expect(title).toBeVisible();
  await expect(term).toBeVisible();
  await shot(page, testInfo, "member progress tab");

  await click(custom);
  await expect(page).toHaveURL(new RegExp(`${CUSTOM}$`));
  await expect(title).toBeVisible();
  await expect(readyMade).toBeVisible();

  await click(overview);
  await expect(page).toHaveURL(/\/reports$/);
  await expect(whosBehind).toBeVisible();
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

test("Confirm the ready-made Balances and Member details open in the report view, to save as a copy", async ({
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
    await page.goto(CUSTOM);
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

  await page.goto(CUSTOM);
  await expect(
    main(page).getByText("Unpaid dues, fees and store orders", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    main(page).getByText("Contact details and profile fields you can see", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(main(page).getByText("Who owes what")).toHaveCount(0);
  await openReady("Balances");
  await openSettings(page);
  await click(page.getByRole("button", { name: /^Filter/ }));
  await click(page.getByRole("button", { name: "Add a filter" }));
  await chooseLast(page, "Column", "Member");
  await chooseLast(page, "Condition", "contains");
  await page.getByRole("textbox", { name: "Value" }).last().fill(t);
  await closePanels(page);
  await expect(rows(page, `Owing${t}`)).toContainText("$85.00");
  await expect(rows(page, `Paid${t}`)).toHaveCount(0);
  await shot(page, testInfo, "balances in the report view");

  await openReady("Member details");
});

test("Confirm someone who can't see money has no ready-made Balances", async ({
  context,
  page,
}) => {
  const viewer = await officer(`View${tag()}`, "view-reports");
  await signIn(context, viewer.email);
  await page.goto(CUSTOM);
  await expect(
    main(page).getByRole("link", { name: /^Member details/ }),
  ).toBeVisible();
  await expect(main(page).getByRole("link", { name: /^Balances/ })).toHaveCount(
    0,
  );
});

test("Confirm the empty preview of each kind of report says what has none yet, as designed", async ({
  context,
  page,
}) => {
  const t = tag();
  const viewer = await officer(
    `Empty${t}`,
    "view-reports",
    "manage-dues-and-fees",
  );
  await signIn(context, viewer.email);

  const lines = [
    ["members", "No members yet."],
    ["events", "No events yet."],
    ["credit", "No credit has been added yet."],
    ["attendance", "No attendance has been recorded yet."],
    ["money", "No charges or payments."],
  ] as const;
  for (const [subject, line] of lines) {
    // No column left to show and no filter: the preview's own line.
    const [saved] = await getDb()
      .insert(savedReports)
      .values({
        memberId: viewer.id,
        name: `Empty ${subject} ${t}`,
        subject,
        term: "current",
        columns: [],
        filters: { rows: [] },
        view: "table",
      })
      .returning({ id: savedReports.id });
    await page.goto(`/reports/${saved!.id}`);
    await expect(main(page).getByText(line, { exact: true })).toBeVisible();
    await expect(main(page).getByText("Nothing to report yet.")).toHaveCount(0);
  }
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
async function chartScene(
  context: BrowserContext,
  {
    held = [
      ["Ay", "2026-09-14", 2],
      ["Bee", "2026-09-16", 3],
      ["Sea", "2026-10-05", 1],
    ],
    term = "current",
  }: { held?: [string, string, number][]; term?: string } = {},
) {
  const t = tag();
  const viewer = await officer(`View${t}`, "view-reports");
  const people = [];
  for (const n of [1, 2, 3]) {
    people.push(await makeMember({ lastName: `Came${n}${t}` }));
  }
  for (const [word, date, attended] of held) {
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
      term,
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

async function showLine(page: Page, by: "Week" | "Month") {
  await click(view(page, "Line"));
  await choose(page, "The line shows", "Attended");
  await choose(page, "For each", by);
}

/** Checks everything "For each" offers, in order, and closes it again. */
async function offersForEach(page: Page, names: string[]) {
  const box = select(page, "For each");
  if ((await box.evaluate((el) => el.tagName)) === "SELECT") {
    await expect(box.locator("option")).toHaveText(names);
    return;
  }
  await click(box);
  await expect(page.getByRole("option")).toHaveText(names);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("option")).toHaveCount(0);
}

/**
 * Checks the closed "For each" box shows the whole of its choice, on as many
 * lines as it needs: one element holds the words, nothing from it out to the
 * box ends them in an ellipsis or has more in it than shows, and every line is
 * inside the box's edges. An ellipsis leaves the element's text whole, so the
 * text alone says nothing.
 */
async function showsWholeChoice(page: Page, choice: string) {
  const box = select(page, "For each");
  await expect(box).toHaveText(choice);
  await expect
    .poll(() =>
      box.evaluate((el, choice) => {
        const holders = [el, ...el.querySelectorAll("*")].filter(
          (part) =>
            part.textContent === choice &&
            ![...part.children].some((child) => child.textContent === choice),
        );
        const cut: string[] = [];
        for (const holder of holders) {
          const range = document.createRange();
          range.selectNodeContents(holder);
          const lines = [...range.getClientRects()];
          const edges = el.getBoundingClientRect();
          if (!lines.length || !holder.checkVisibility()) cut.push("not shown");
          // Half a pixel is rounding.
          if (
            lines.some(
              (line) =>
                line.left < edges.left - 0.5 ||
                line.right > edges.right + 0.5 ||
                line.top < edges.top - 0.5 ||
                line.bottom > edges.bottom + 0.5,
            )
          )
            cut.push("past the box's edges");
          for (let at: Element | null = holder; at; at = at.parentElement) {
            const style = getComputedStyle(at);
            if (style.textOverflow === "ellipsis") cut.push("an ellipsis");
            // An inline element has no size of its own to overflow. The box's
            // tap area reaches past its top and bottom, which counts as more
            // height though nothing is cut: the lines inside the box's edges,
            // above, cover its own height.
            if (
              style.display !== "inline" &&
              (at.scrollWidth > at.clientWidth ||
                (at !== el && at.scrollHeight > at.clientHeight))
            )
              cut.push(`more than shows in a ${at.tagName.toLowerCase()}`);
            if (at === el) break;
          }
        }
        return { holders: holders.length, cut };
      }, choice),
    )
    .toEqual({ holders: 1, cut: [] });
}

/** The page scrolls up and down only: it's no wider than the screen. */
async function fitsScreen(page: Page) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(page.viewportSize()!.width);
}

/**
 * A saved line chart, opened on a 320px screen, fits it with either choice.
 * The page is loaded again at that width, because narrowing an open page can
 * leave the chart at its old width.
 */
async function fitsNarrowScreen(page: Page, choices: string[]) {
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: size.height });
  await page.reload();
  for (const choice of choices) {
    await choose(page, "For each", choice);
    await expect(columnHeaders(page).first()).toHaveText(choice);
    await fitsScreen(page);
  }
  await page.setViewportSize(size);
}

const rowHeaders = (page: Page) =>
  main(page).getByRole("table").getByRole("rowheader");
const columnHeaders = (page: Page) =>
  main(page).getByRole("table").getByRole("columnheader");

/** The chart's tooltip, told apart from toasts by what it holds. */
const tooltip = (page: Page, holding: string) =>
  main(page).getByRole("status").filter({ hasText: holding });

/** How far inside the report's box the tooltip is, at its nearer side. */
async function insideBox(page: Page, tip: Locator) {
  const box = main(page)
    .getByRole("region")
    .filter({ has: page.getByRole("img", { name: /^Attended by / }) });
  const outer = (await box.boundingBox())!;
  const inner = (await tip.boundingBox())!;
  return Math.min(
    inner.x - outer.x,
    outer.x + outer.width - (inner.x + inner.width),
  );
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

  await click(view(page, "Line"));
  await expect(view(page, "Line")).toBeChecked();
  await expect(select(page, "For each")).toHaveText("Week");
  await offersForEach(page, ["Week", "Month"]);
  await choose(page, "The line shows", "Attended");
  await expect(chart(page)).toHaveAccessibleName(
    "Attended by week, 4 weeks, highest Sep 13 – 19, 5",
  );
  await expect(columnHeaders(page)).toHaveText(["Week", "Attended"]);
  // Every week from the first to the last, the empty ones too.
  await expect(rowHeaders(page)).toHaveText([
    "Sep 13 – 19",
    "Sep 20 – 26",
    "Sep 27 – Oct 3",
    "Oct 4 – 10",
  ]);
  await expect(value(page, "Sep 13 – 19")).toHaveText("5");
  await expect(value(page, "Sep 20 – 26")).toHaveText("0");
  await expect(value(page, "Oct 4 – 10")).toHaveText("1");
  // The axis has room for one date: the week's Sunday.
  await expect(chart(page)).toContainText("Oct 4");
  await expect(chart(page)).not.toContainText("–");

  await chart(page).focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
  await expect(tooltip(page, "Oct 4")).toHaveText(/^1\s*Oct 4 – 10$/);
  await fitsScreen(page);
  await shot(page, testInfo, "line chart by week");

  await choose(page, "For each", "Month");
  await expect(chart(page)).toHaveAccessibleName(
    "Attended by month, 2 months, highest Sep, 5",
  );
  await expect(columnHeaders(page)).toHaveText(["Month", "Attended"]);
  await expect(rowHeaders(page)).toHaveText(["Sep", "Oct"]);
  await expect(value(page, "Sep")).toHaveText("5");
  await expect(value(page, "Oct")).toHaveText("1");
  await expect(chart(page)).toContainText("Oct");
  await fitsScreen(page);
  await shot(page, testInfo, "line chart by month");

  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await fitsNarrowScreen(page, ["Week", "Month"]);
});

test("Confirm a line chart over two years gives every label its year, with the tooltip inside the box", async ({
  context,
  page,
}, testInfo) => {
  const { id } = await chartScene(context, {
    held: [
      ["Old", "2025-12-30", 2],
      ["New", "2026-01-06", 3],
    ],
    term: "all",
  });
  await page.goto(`/reports/${id}`);
  await showLine(page, "Week");

  const first = "Dec 28, 2025 – Jan 3, 2026";
  const last = "Jan 4 – 10, 2026";
  await expect(rowHeaders(page)).toHaveText([first, last]);
  await expect(chart(page)).toHaveAccessibleName(
    `Attended by week, 2 weeks, highest ${last}, 3`,
  );
  await expect(chart(page)).toContainText("Jan 4, 2026");
  await expect(chart(page)).not.toContainText("–");

  // The longest labels, at the points nearest each side.
  await chart(page).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(tooltip(page, first)).toBeVisible();
  expect(await insideBox(page, tooltip(page, first))).toBeGreaterThanOrEqual(
    7.5,
  );
  await page.keyboard.press("ArrowRight");
  await expect(tooltip(page, last)).toBeVisible();
  expect(await insideBox(page, tooltip(page, last))).toBeGreaterThanOrEqual(
    7.5,
  );
  await shot(page, testInfo, "two years by week");

  await choose(page, "For each", "Month");
  await expect(rowHeaders(page)).toHaveText(["Dec 2025", "Jan 2026"]);
  await expect(chart(page)).toContainText("Jan 2026");
  await shot(page, testInfo, "two years by month");
});

test("Confirm a money report's line chart names Next due in its week and month choices", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await officer(
    `Money${t}`,
    "view-reports",
    "manage-dues-and-fees",
  );
  const type = await makeAccountType(`Owing type ${t}`);
  // Due Thursday, March 19, 2099.
  await arrangeDues(await makeTreasurer(`Setter${t}`), type.id, "85.00");
  await makeMember({ lastName: `Owing${t}`, typeId: type.id });
  // An account type with no dues, so this member has no next due date.
  const free = await makeAccountType(`Free type ${t}`);
  await makeMember({ lastName: `Paid${t}`, typeId: free.id });
  await signIn(context, treasurer.email);
  await page.goto(NEW);
  await pickSetting(page, "Report on", "Money");
  await showColumns(page, "Next due");
  await addFilter(page, "Member", `Owing${t}`);
  await expect(rows(page, `Owing${t}`)).toContainText("$85.00");

  await click(view(page, "Line"));
  await expect(select(page, "For each")).toHaveText("Week (Next due)");
  await offersForEach(page, ["Week (Next due)", "Month (Next due)"]);
  await showsWholeChoice(page, "Week (Next due)");
  await expect(columnHeaders(page)).toHaveText([
    "Week (Next due)",
    "Balance due",
  ]);
  await expect(rowHeaders(page)).toHaveText(["Mar 15 – 21"]);
  // Named, because the drawing inside the chart is an unnamed image too.
  const drawing = main(page).getByRole("img", { name: /^Balance due by / });
  await expect(drawing).toHaveAccessibleName(
    /^Balance due by week \(Next due\), /,
  );
  await fitsScreen(page);
  await shot(page, testInfo, "money by week of next due");

  await choose(page, "For each", "Month (Next due)");
  await showsWholeChoice(page, "Month (Next due)");
  await expect(columnHeaders(page)).toHaveText([
    "Month (Next due)",
    "Balance due",
  ]);
  await expect(rowHeaders(page)).toHaveText(["Mar"]);
  await expect(drawing).toHaveAccessibleName(
    /^Balance due by month \(Next due\), /,
  );
  await fitsScreen(page);
  await shot(page, testInfo, "money by month of next due");

  // Saved, so it can be opened again on a narrower screen.
  await click(page.getByRole("button", { name: "Save", exact: true }));
  await click(
    page
      .getByRole("dialog", { name: "Save report" })
      .getByRole("button", { name: "Save report" }),
  );
  await expect(page).toHaveURL(SAVED_URL);
  await expect(columnHeaders(page)).toHaveText([
    "Month (Next due)",
    "Balance due",
  ]);
  await fitsNarrowScreen(page, ["Week (Next due)", "Month (Next due)"]);

  // With no row that has a date, a line says so where the chart would be.
  await page.goto(NEW);
  await pickSetting(page, "Report on", "Money");
  await showColumns(page, "Next due");
  await addFilter(page, "Member", `Paid${t}`);
  await expect(rows(page, `Paid${t}`)).toContainText("$0.00");
  await click(view(page, "Line"));
  await expect(
    main(page).getByText("None of these rows has a date to chart.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(select(page, "The line shows")).toBeVisible();
  await expect(select(page, "For each")).toHaveText("Week (Next due)");
  // No image at all, so a chart under any name would fail this.
  await expect(main(page).getByRole("img")).toHaveCount(0);
  await shot(page, testInfo, "no dates to chart");
});

test("Confirm a report with no number column says which to add, or that its kind has none", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await officer(
    `Money${t}`,
    "view-reports",
    "manage-dues-and-fees",
  );
  await signIn(context, treasurer.email);
  // Every line under "View" about a chart or line chart that can't be chosen.
  const why = main(page).getByText(
    /to see a (line )?chart\.|there's no (line )?chart\./,
  );
  /** Neither chart can be chosen, and only this line says why. */
  const noChart = async (line: string) => {
    await expect(why).toHaveText([line]);
    await expect(view(page, "Table")).toBeChecked();
    await expect(view(page, "Bar")).toBeDisabled();
    await expect(view(page, "Line")).toBeDisabled();
  };

  for (const { subject, columns, add, then } of [
    {
      subject: "credit",
      columns: ["member", "requirement"],
      add: "Hours",
      then: "Credit reports have no dates, so there's no line chart.",
    },
    {
      subject: "events",
      columns: ["event"],
      add: "Attended",
      then: "Add the Date column to see a line chart.",
    },
    {
      subject: "money",
      columns: ["member"],
      add: "Balance due",
      then: "Add the Next due column to see a line chart.",
    },
  ]) {
    const id = await savedReport(treasurer, {
      name: `${subject} ${t}`,
      search: t,
      columns,
      more: { subject, filters: { rows: [] } },
    });
    await page.goto(`/reports/${id}`);
    await noChart(`Add the ${add} column to see a chart.`);
    await shot(page, testInfo, `${subject} without a number column`);
    await showColumns(page, add);
    await expect(view(page, "Bar")).toBeEnabled();
    await expect(why).toHaveText([then]);
  }

  // A new report is about members until another kind is picked.
  await page.goto(NEW);
  await noChart("Members reports have no numbers, so there's no chart.");
  await shot(page, testInfo, "members have no chart");
  await pickSetting(page, "Report on", "Attendance");
  await noChart("Attendance reports have no numbers, so there's no chart.");
  await shot(page, testInfo, "attendance has no chart");
});

test("Confirm a report with no date column shown says which column to add for a line chart", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await officer(
    `Money${t}`,
    "view-reports",
    "manage-dues-and-fees",
  );
  const events = (columns: string[]) =>
    savedReport(treasurer, {
      name: `${columns.join(" ")} ${t}`,
      search: t,
      columns,
      more: { subject: "events", filters: { rows: [] } },
    });
  const undated = await events(["event", "attended"]);
  const bare = await events(["event"]);
  await signIn(context, treasurer.email);
  const lineMessage = main(page).getByText(/to see a line chart|no line chart/);
  const says = (text: string) => main(page).getByText(text, { exact: true });

  await page.goto(`/reports/${undated}`);
  await expect(says("Add the Date column to see a line chart.")).toBeVisible();
  await expect(view(page, "Line")).toBeDisabled();
  await expect(view(page, "Bar")).toBeEnabled();
  await shot(page, testInfo, "events without the date column");
  await showColumns(page, "Date");
  await expect(view(page, "Line")).toBeEnabled();
  await expect(lineMessage).toHaveCount(0);

  await page.goto(NEW);
  await pickSetting(page, "Report on", "Money");
  await expect(
    says("Add the Next due column to see a line chart."),
  ).toBeVisible();
  await expect(view(page, "Line")).toBeDisabled();
  await expect(view(page, "Bar")).toBeEnabled();
  await shot(page, testInfo, "money without the next due column");

  await page.goto(NEW);
  await pickSetting(page, "Report on", "Credit");
  await expect(
    says("Credit reports have no dates, so there's no line chart."),
  ).toBeVisible();
  await expect(view(page, "Line")).toBeDisabled();
  await expect(view(page, "Bar")).toBeEnabled();
  await shot(page, testInfo, "credit has no line chart");

  // With no number column either, only that line shows: one thing at a time.
  await page.goto(`/reports/${bare}`);
  await expect(says("Add the Attended column to see a chart.")).toBeVisible();
  await expect(lineMessage).toHaveCount(0);
});

test("Confirm a report saved as a chart opens again as that chart", async ({
  context,
  page,
}, testInfo) => {
  const { id } = await chartScene(context);
  await page.goto(`/reports/${id}`);
  await showLine(page, "Week");
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

  await page.goto(`/reports/${id}`);
  await expect(view(page, "Line")).toBeChecked();
  await expect(select(page, "The line shows")).toHaveText("Attended");
  await expect(select(page, "For each")).toHaveText("Week");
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

    await showLine(page, "Month");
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

  await showLine(page, "Month");
  await expect(chart(page)).toHaveAccessibleName(/^Attended by month/);
  await expect(table).toHaveCount(1);
  await expect(header("Attended")).toHaveCount(1);
  await expect(value(page, /Sep/)).toHaveText("5");
  await expect(value(page, /Oct/)).toHaveText("1");
  await shot(page, testInfo, "chart with its table");
});

// A service worker would send the page's requests itself, so one couldn't be
// held back.
test.describe("while another kind is still loading", () => {
  test.use({ serviceWorkers: "block" });

  test("Confirm a term picked before the new kind's data arrives still ends with that kind's usual columns, and Save enabled", async ({
    context,
    page,
  }) => {
    const t = tag();
    const viewer = await officer(`View${t}`, "view-reports");
    const member = await makeMember({ lastName: `Sub${t}` });
    const requirement = await makeRequirement(
      `Last ${t}`,
      "hours",
      [],
      LAST_TERM,
    );
    await addCredit(requirement.id, member.id, 60, LAST_TERM);
    await signIn(context, viewer.email);
    await page.goto(NEW);
    await expect(columnHeader(page, "Name")).toBeVisible();

    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let held = 0;
    await page.route(
      (url) => url.pathname === NEW,
      async (route) => {
        const request = route.request();
        const firstLoad =
          held === 0 &&
          request.method() === "POST" &&
          (request.postData() ?? "").includes('"credit"');
        if (firstLoad) {
          held += 1;
          await released;
        }
        await route.fallback();
      },
    );
    await pickSetting(page, "Report on", "Credit");
    await expect.poll(() => held, "Credit's data is held back").toBe(1);
    await pickSetting(page, "Term", seedTerms.spring2026.name);
    release();

    await expectUsualCredit(page);
    await expectAbout(page, "Credit", seedTerms.spring2026.name);
  });
});

test("Confirm on a phone a report's table has its columns in the same order before the page's scripts run as after", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), "Only phones put the numbers first.");
  const t = tag();
  const viewer = await officer(`View${t}`, "view-reports");
  const member = await makeMember({ lastName: `Cols${t}` });
  const interviews = await makeRequirement(`Interviews ${t}`, "count");
  await addCredit(interviews.id, member.id, 7);
  const id = await savedReport(viewer, {
    name: `Order ${t}`,
    search: t,
    more: {
      subject: "credit",
      columns: ["member", "requirement", "hours", "count"],
      filters: {
        rows: [{ column: "member", condition: "contains", value: `Cols${t}` }],
      },
    },
  });
  await signIn(context, viewer.email);

  const { tab, runScripts } = await openWithoutScripts(
    context,
    `/reports/${id}`,
  );
  await expect(rows(tab, `Interviews ${t}`)).toBeVisible();
  const headers = () => main(tab).getByRole("columnheader").allInnerTexts();
  const drawn = await headers();

  runScripts();
  // "Edit" only answers once the page runs.
  const sheet = tab.getByRole("dialog", { name: "Report settings" });
  await answers(tab.getByRole("button", { name: "Edit", exact: true }), sheet);
  await closeAgain(tab, sheet);

  expect(await headers()).toEqual(drawn);
});
