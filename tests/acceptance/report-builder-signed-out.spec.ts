import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { savedReports } from "../../server/db/schema.ts";
import { seedTerms } from "../../server/db/seed.ts";
import { expect, test } from "../support/test";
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
import { addCredit, makeRequirement } from "./reports-helpers";
import { LAST_TERM, choose, makeMember as makeRow } from "./roster-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { signOut } from "./sign-out-helpers";
import {
  COOKIE_GONE,
  DOWNLOAD_REFUSED_TEXT,
  ENDED_ON_SERVER,
  expectNotStored,
  expectSignedOut,
  expectStored,
  fillSignIn,
  goToSignIn,
  makeMember,
  signedOutDialog,
  startSession,
  stored,
  tag,
  useOwnClientAddress,
} from "./signed-out-helpers";

// A member whose session ends while they have a report set up: after signing in
// from "You're signed out", the report builder is as they left it. Only they get
// it back, and signing out deletes it.
//
// Each test makes its own officer, members and reports, with a tag in their
// names, and filters each table to them.
needsDatabase();

test.beforeEach(({ context }) => useOwnClientAddress(context));

const filterChip = (page: Page, value: string) =>
  main(page).getByRole("button", {
    name: new RegExp(`contains ${value}, remove$`),
  });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const radio = (page: Page, name: string) =>
  page.getByRole("radio", { name, exact: true });
const dataRows = (page: Page) =>
  main(page).getByRole("table").locator("tbody tr");

async function openFilter(page: Page) {
  await openSettings(page);
  await click(page.getByRole("button", { name: /^Filter/ }));
}

/** Presses Save changes on a saved report and waits until it has saved. */
async function saveChanges(page: Page, path: string) {
  // A save reads the page again from the server; wait for that answer too.
  const refreshed = page.waitForResponse((response) => {
    const request = response.request();
    const headers = request.headers();
    return (
      new URL(response.url()).pathname === path &&
      request.method() === "GET" &&
      headers["rsc"] === "1" &&
      !headers["next-router-prefetch"]
    );
  });
  await click(button(page, "Save changes"));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await (await refreshed).finished();
}

async function reportWhere(by: { name: string } | { id: string }) {
  const [report] = await getDb()
    .select()
    .from(savedReports)
    .where(
      "id" in by ? eq(savedReports.id, by.id) : eq(savedReports.name, by.name),
    );
  return report;
}

test("Confirm a new report refused a download comes back after signing in as it was set up, a filter removed then stays removed, and signing out keeps none of it", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeMember("view-reports", "download-csvs");
  await makeRow({ lastName: `Aa${t}`, phone: `555-a-${t}` });
  await makeRow({ lastName: `Zz${t}`, phone: `555-z-${t}` });
  const nameHeader = columnHeader(page, "Name");
  const expectSetUp = async () => {
    await expect(filterChip(page, t)).toBeVisible();
    await expect(columnHeader(page, "Phone")).toBeVisible();
    await expect(nameHeader).toHaveAttribute("aria-sort", "descending");
    await expect(dataRows(page)).toHaveText([
      new RegExp(`Zz${t}.*555-z-${t}`),
      new RegExp(`Aa${t}.*555-a-${t}`),
    ]);
  };

  await startSession(context, officer);
  await page.goto(NEW);
  await showColumns(page, "Phone");
  // The officer's own last name is another tag, so only the two rows match.
  await addFilter(page, "Name", t);
  await click(nameHeader.getByRole("button"));
  await click(nameHeader.getByRole("button"));
  await expectSetUp();

  await ENDED_ON_SERVER.end(context, officer);
  await click(button(page, "Download CSV"));
  await expectSignedOut(page, DOWNLOAD_REFUSED_TEXT);
  await goToSignIn(page);
  await fillSignIn(page, officer);
  await expect(page).toHaveURL((url) => url.pathname === NEW);
  await expectSetUp();
  await shot(page, testInfo, "report back after signing in");

  const [file] = await Promise.all([
    page.waitForEvent("download"),
    click(button(page, "Download CSV")),
  ]);
  expect(file.suggestedFilename()).toMatch(/\.csv$/);

  // Removed by hand, the filter isn't typed back when the panel opens again.
  await openFilter(page);
  await click(button(page, "Remove this filter"));
  await closePanels(page);
  await openFilter(page);
  await expect(button(page, "Add a filter")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Value" })).toHaveCount(0);
  await click(button(page, "Add a filter"));
  await choose(page, "Column", "Name");
  await expect(page.getByRole("textbox", { name: "Value" })).toHaveValue("");
  await closePanels(page);
  await expect(filterChip(page, t)).toHaveCount(0);

  // Signing out in another tab deletes what this one keeps.
  const other = await context.newPage();
  await other.goto("/reports");
  await signOut(other, "the account menu", officer.lastName);
  await expect(button(page, "Sign in")).toBeVisible();
  await expectNotStored(page, t);
  expect(await stored(page)).not.toContain("hq:kept-forms:");
});

test("Confirm a new report about another kind and term, refused Save, comes back with its kind, term, columns, filter, chart, name and sharing, and saves as set up", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeMember("view-reports");
  const row = await makeRow({ lastName: `Sub${t}` });
  const requirement = await makeRequirement(
    `Last ${t}`,
    "hours",
    [],
    LAST_TERM,
  );
  await addCredit(requirement.id, row.id, 60, LAST_TERM);
  const term = seedTerms.spring2026.name;
  const chart = main(page).getByRole("img", { name: /^Hours by requirement/i });
  const expectSetUp = async () => {
    await expectAbout(page, "Credit", term);
    await expect(filterChip(page, `Sub${t}`)).toBeVisible();
    await expect(radio(page, "Bar")).toBeChecked();
    await expect(chart).toBeVisible();
    await click(radio(page, "Table"));
    for (const column of ["Member", "Requirement", "Hours"]) {
      await expect(columnHeader(page, column)).toBeVisible();
    }
    await expect(columnHeader(page, "Count")).toHaveCount(0);
    await expect(rows(page, `Last ${t}`)).toHaveCount(1);
    await click(radio(page, "Bar"));
    await expect(chart).toBeVisible();
  };
  const name = `Kept ${t}`;
  const saveDialog = page.getByRole("dialog", { name: "Save report" });
  const nameField = saveDialog.getByRole("textbox", { name: "Name" });
  const everyone = saveDialog.getByRole("radio", {
    name: "Everyone with View reports",
  });
  const confirmSave = () =>
    click(saveDialog.getByRole("button", { name: "Save report" }));

  await startSession(context, officer);
  await page.goto(NEW);
  await pickSetting(page, "Report on", "Credit");
  await pickSetting(page, "Term", term);
  if (isPhone(page)) await openSettings(page);
  else await click(page.getByRole("button", { name: /^Columns/ }));
  await page
    .getByRole("dialog")
    .getByRole("checkbox", { name: "Count", exact: true })
    .uncheck();
  await closePanels(page);
  await addFilter(page, "Member", `Sub${t}`);
  await click(radio(page, "Bar"));
  await choose(page, "For each", "Requirement");
  await expectSetUp();

  await ENDED_ON_SERVER.end(context, officer);
  await click(button(page, "Save"));
  await nameField.fill(name);
  await click(everyone);
  await confirmSave();
  await expectSignedOut(page);
  expect(await reportWhere({ name })).toBeUndefined();
  await goToSignIn(page);
  await fillSignIn(page, officer);
  await expect(page).toHaveURL((url) => url.pathname === NEW);
  await expectSetUp();
  await shot(page, testInfo, "credit report back after signing in");

  // The window waits for Save, and then holds what was typed and chosen.
  await expect(saveDialog).toHaveCount(0);
  await click(button(page, "Save"));
  await expect(nameField).toHaveValue(name);
  await expect(everyone).toBeChecked();
  await confirmSave();
  await expect(page).toHaveURL(SAVED_URL);
  expect(await reportWhere({ name })).toMatchObject({
    subject: "credit",
    term: LAST_TERM,
    columns: ["member", "requirement", "hours"],
    filters: {
      rows: [{ column: "member", condition: "contains", value: `Sub${t}` }],
    },
    view: "bar",
    chart: { shows: "hours", forEach: "requirement" },
    shared: true,
  });
});

test("Confirm a kind picked just as the session ended has its usual columns after signing in, and Save enabled", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeMember("view-reports");
  const row = await makeRow({ lastName: `Sub${t}` });
  const requirement = await makeRequirement(`Now ${t}`, "hours");
  await addCredit(requirement.id, row.id, 60);

  await startSession(context, officer);
  await page.goto(NEW);
  await expect(columnHeader(page, "Name")).toBeVisible();
  await ENDED_ON_SERVER.end(context, officer);
  // Not pickSetting: on a phone it closes every window, this one too.
  await openSettings(page);
  await choose(page, "Report on", "Credit");
  await expect(signedOutDialog(page)).toBeVisible();
  await goToSignIn(page);
  await fillSignIn(page, officer);
  await expect(page).toHaveURL((url) => url.pathname === NEW);

  await expectAbout(page, "Credit", seedTerms.fall2026.name);
  await expectUsualCredit(page);
});

test("Confirm a changed filter on a saved report, refused Save changes, is back after signing in, and Save changes stores it", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeMember("view-reports");
  await makeRow({ lastName: `Old${t}` });
  await makeRow({ lastName: `New${t}` });
  const id = await savedReport(officer, {
    name: `Changed ${t}`,
    search: `Old${t}`,
  });
  const search = async () =>
    (
      (await reportWhere({ id }))!.filters as { rows: { value: string }[] }
    ).rows.map((r) => r.value);

  await startSession(context, officer);
  await page.goto(`/reports/${id}`);
  await expect(rows(page, `Old${t}`)).toHaveCount(1);
  await openFilter(page);
  await page.getByRole("textbox", { name: "Value" }).fill(`New${t}`);
  await closePanels(page);
  await expect(rows(page, `New${t}`)).toHaveCount(1);

  await COOKIE_GONE.end(context, officer);
  await click(button(page, "Save changes"));
  await expectSignedOut(page);
  await goToSignIn(page);
  await fillSignIn(page, officer);
  await expect(page).toHaveURL((url) => url.pathname === `/reports/${id}`);
  await expect(filterChip(page, `New${t}`)).toBeVisible();
  await expect(rows(page, `New${t}`)).toHaveCount(1);
  await expect(rows(page, `Old${t}`)).toHaveCount(0);
  expect(await search()).toEqual([`Old${t}`]);

  await click(button(page, "Save changes"));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect(await search()).toEqual([`New${t}`]);
});

test("Confirm going back to the first kind just as the session ended has its usual columns after signing in, and Save enabled", async ({
  context,
  page,
}) => {
  const officer = await makeMember("view-reports");

  await startSession(context, officer);
  await page.goto(NEW);
  await pickSetting(page, "Report on", "Credit");
  await expect(button(page, "Save")).toBeEnabled();
  await ENDED_ON_SERVER.end(context, officer);
  // Not pickSetting: on a phone it closes every window, this one too.
  await openSettings(page);
  await choose(page, "Report on", "Members");
  await expect(signedOutDialog(page)).toBeVisible();
  await goToSignIn(page);
  await fillSignIn(page, officer);
  await expect(page).toHaveURL((url) => url.pathname === NEW);

  await expectAbout(page, "Members", seedTerms.fall2026.name);
  await expect(button(page, "Save")).toBeEnabled();
  await expect(columnHeader(page, "Name")).toBeVisible();
  await expect(
    isPhone(page)
      ? main(page).getByText(/ · 1 column · /)
      : page.getByRole("button", { name: /^Columns\s*1$/ }),
  ).toBeVisible();
});

test("Confirm a filter changed back after a save, then refused Save changes, is the changed-back one after signing in, and Save changes stores it", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeMember("view-reports");
  await makeRow({ lastName: `Old${t}` });
  await makeRow({ lastName: `New${t}` });
  const id = await savedReport(officer, {
    name: `Back ${t}`,
    search: `Old${t}`,
  });
  const path = `/reports/${id}`;
  const search = async () =>
    (
      (await reportWhere({ id }))!.filters as { rows: { value: string }[] }
    ).rows.map((r) => r.value);
  const changeFilter = async (value: string) => {
    await openFilter(page);
    await page.getByRole("textbox", { name: "Value" }).fill(value);
    await closePanels(page);
    await expect(rows(page, value)).toHaveCount(1);
  };

  await startSession(context, officer);
  await page.goto(path);
  await expect(rows(page, `Old${t}`)).toHaveCount(1);
  await changeFilter(`New${t}`);
  await saveChanges(page, path);
  expect(await search()).toEqual([`New${t}`]);
  await changeFilter(`Old${t}`);

  await ENDED_ON_SERVER.end(context, officer);
  await click(button(page, "Save changes"));
  await expectSignedOut(page);
  await goToSignIn(page);
  await fillSignIn(page, officer);
  await expect(page).toHaveURL((url) => url.pathname === path);
  await expect(filterChip(page, `Old${t}`)).toBeVisible();
  await expect(filterChip(page, `New${t}`)).toHaveCount(0);
  await expect(rows(page, `Old${t}`)).toHaveCount(1);
  await expect(rows(page, `New${t}`)).toHaveCount(0);
  expect(await search()).toEqual([`New${t}`]);

  await click(button(page, "Save changes"));
  await expect.poll(search).toEqual([`Old${t}`]);
});

test("Confirm a filter added and saved, then changed by another officer, shows the officer's version after signing in from a refused download", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeMember("view-reports", "download-csvs");
  await makeRow({ lastName: `Aa${t}` });
  await makeRow({ lastName: `Bb${t}` });
  const id = await savedReport(officer, { name: `Theirs ${t}`, search: t });
  const path = `/reports/${id}`;

  await startSession(context, officer);
  await page.goto(path);
  await expect(rows(page, t)).toHaveCount(2);
  // A second filter beside the saved one, so the last of each field is its own.
  await openFilter(page);
  await click(button(page, "Add a filter"));
  for (const [field, option] of [
    ["Column", "Name"],
    ["Condition", "contains"],
  ] as const) {
    await click(page.getByRole("combobox", { name: field }).last());
    await click(page.getByRole("option", { name: option, exact: true }));
  }
  await page.getByRole("textbox", { name: "Value" }).last().fill(`Aa${t}`);
  await closePanels(page);
  await expect(rows(page, t)).toHaveCount(1);
  await saveChanges(page, path);
  await getDb()
    .update(savedReports)
    .set({
      filters: {
        rows: [{ column: "name", condition: "contains", value: `Bb${t}` }],
      },
    })
    .where(eq(savedReports.id, id));

  await ENDED_ON_SERVER.end(context, officer);
  await click(button(page, "Download CSV"));
  await expectSignedOut(page, DOWNLOAD_REFUSED_TEXT);
  await goToSignIn(page);
  // Nothing was unsaved, so nothing is kept. Checked before signing in: the
  // page shows the saved report for a moment before anything is typed back.
  expect(await stored(page)).not.toContain("hq:kept-forms:");
  await fillSignIn(page, officer);
  await expect(page).toHaveURL((url) => url.pathname === path);
  await expect(filterChip(page, `Bb${t}`)).toBeVisible();
  await expect(filterChip(page, `Aa${t}`)).toHaveCount(0);
  await expect(rows(page, `Bb${t}`)).toHaveCount(1);
  await expect(rows(page, `Aa${t}`)).toHaveCount(0);
});

test("Confirm a different member who signs in on the same tab gets the report builder without the first member's filter, and the kept copy is gone", async ({
  context,
  page,
}) => {
  const first = await makeMember("view-reports", "download-csvs");
  const second = await makeMember("view-reports", "download-csvs");
  const secret = `private-${tag()}`;

  await startSession(context, first);
  await page.goto(NEW);
  await addFilter(page, "Name", secret);
  await ENDED_ON_SERVER.end(context, first);
  await click(button(page, "Download CSV"));
  await expectSignedOut(page, DOWNLOAD_REFUSED_TEXT);
  await goToSignIn(page);
  await expectStored(page, secret);

  await fillSignIn(page, second);
  await expect(page).toHaveURL((url) => url.pathname === NEW);
  await expect(page.getByRole("heading", { name: "New report" })).toBeVisible();
  await expectNotStored(page, secret);
  await expect(filterChip(page, secret)).toHaveCount(0);
  await page.goto(NEW);
  await expect(button(page, "Download CSV")).toBeVisible();
  await expect(filterChip(page, secret)).toHaveCount(0);
});
