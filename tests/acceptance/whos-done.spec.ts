import { readFile } from "node:fs/promises";
import type { BrowserContext, Download, Page } from "@playwright/test";
import Papa from "papaparse";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  arrangeTask,
  finish,
  makeAccountType,
  makeCsvOnly,
  makeMember,
  makeTaskOfficer,
  submit,
  tag,
} from "./whos-done-helpers";

// Completion, the officers' task table, in the browser at phone and desktop width (/tasks/{id}/members).
// What each state means, and what the file holds cell by cell, is in whos-done.test.ts.
//
// What the tests expect on screen: the title is the page's "h1"; the tabs, in this order, are "All", then
// "Not yet due" until the due date and "Overdue" after it, then "Waiting for approval" (a task done with a
// form only), then "Done", each with its count in its name. The columns are "Member", "Status", "Done on"
// (a day like "Mar 4", or "–") and "Member status" (the account type). The Status words are "Done",
// "Waiting for approval", "Sent back", "Overdue" and "Not yet due". The field is "Search members". "Download
// CSV" and "Edit task" are text buttons beside the title on desktop and in a row under it on phones; the
// button downloads what the tab and search show and says "Downloaded <file name>.". The empty tabs say "None
// overdue.", "None completed.", "None waiting for approval." and "None left to do.".
//
// Every test makes its own officer, account type, members and a task with a title only it uses. The clock
// can't be pinned in the browser, so due dates are days away from today (never the boundary) and the
// file's date is only checked as a date; which side of the boundary each state falls on is in
// whos-done.test.ts.

needsDatabase();

const main = (page: Page) => page.getByRole("main");
// A day like "Mar 4". A row's text runs its cells together ("DoneMar 4Task type"), so no word boundary
// can be relied on on either side.
const DAY = /[A-Z][a-z]{2} \d{1,2}(?!\d)/;
const FILE_DAY = String.raw`\d{4}-\d{2}-\d{2}`;

const tab = (page: Page, name: string) =>
  main(page).getByRole("tab", { name: new RegExp(`^${name}`) });
const row = (page: Page, last: string) =>
  main(page).getByRole("row", { name: new RegExp(last) });
const downloadButton = (page: Page) =>
  page.getByRole("button", { name: "Download CSV", exact: true });
const editTask = (page: Page) =>
  page
    .getByRole("link", { name: "Edit task" })
    .or(page.getByRole("button", { name: "Edit task" }));

/** The tabs' names, in order, without their counters. */
async function tabNames(page: Page) {
  return (await main(page).getByRole("tab").allInnerTexts()).map((t) =>
    t.replace(/[\s\d]+$/, "").trim(),
  );
}

/** A downloaded file read the way a spreadsheet would. */
async function readFileOf(download: Download) {
  const csv = await readFile(await download.path(), "utf8");
  const parsed = Papa.parse<string[]>(csv.replace(/^﻿/, ""), {
    skipEmptyLines: true,
  });
  const [header, ...body] = parsed.data;
  return {
    header: header!,
    rows: body.map((cells) =>
      Object.fromEntries(header!.map((h, i) => [h, cells[i]!])),
    ) as Record<string, string>[],
  };
}

/**
 * An officer and a task done with a form that was due three days ago: Adams is done (approved, so they
 * did it), Brown has sent their answers and waits for approval, Dunn and East haven't, so are overdue.
 */
async function formTask() {
  const t = tag();
  const type = await makeAccountType(`Task type ${t}`);
  const officer = await makeTaskOfficer(`Officer${t}`);
  const title = `Sign the waiver ${t}`;
  const make = (last: string) =>
    makeMember({ lastName: `${last}${t}`, typeId: type.id });
  const adams = await make("Adams");
  const brown = await make("Brown");
  const dunn = await make("Dunn");
  const east = await make("East");
  const id = await arrangeTask(officer, {
    title,
    typeId: type.id,
    dueIn: -3,
    how: "form",
  });
  await finish(id, adams, { approved: true });
  await submit(id, brown);
  return { t, type, officer, title, id, adams, brown, dunn, east };
}

const open = async (
  page: Page,
  context: BrowserContext,
  s: { officer: { email: string }; id: string },
) => {
  await signIn(context, s.officer.email);
  await page.goto(`/tasks/${s.id}/members`);
};

test("Confirm an officer opens a form task's table and every member it covers shows as Done, Waiting for approval or Overdue, with the day they did it and their account type", async ({
  context,
  page,
}, testInfo) => {
  const s = await formTask();
  await open(page, context, s);
  await expect(
    page.getByRole("heading", { name: s.title, level: 1 }),
  ).toBeVisible();

  expect(await tabNames(page)).toEqual([
    "All",
    "Overdue",
    "Waiting for approval",
    "Done",
  ]);
  await expect(tab(page, "All")).toContainText("4");
  await expect(tab(page, "Overdue")).toContainText("2");
  await expect(tab(page, "Waiting for approval")).toContainText("1");
  await expect(tab(page, "Done")).toContainText("1");
  for (const name of ["Member", "Status", "Done on", "Member status"]) {
    await expect(
      main(page).getByRole("columnheader", { name, exact: true }),
    ).toBeVisible();
  }

  await expect(row(page, `Adams${s.t}`)).toContainText("Done");
  await expect(row(page, `Adams${s.t}`)).toContainText(DAY);
  await expect(row(page, `Adams${s.t}`)).toContainText(s.type.name);
  await expect(row(page, `Brown${s.t}`)).toContainText("Waiting for approval");
  await expect(row(page, `Brown${s.t}`)).toContainText("–");
  await expect(row(page, `Brown${s.t}`)).toContainText(s.type.name);
  await expect(row(page, `Dunn${s.t}`)).toContainText("Overdue");
  await expect(row(page, `East${s.t}`)).toContainText("Overdue");
  await shot(page, testInfo, "whos done form task");
});

test("Confirm before the due date a task with no form shows Done and Not yet due, with no Waiting for approval or Overdue tab", async ({
  context,
  page,
}) => {
  const t = tag();
  const type = await makeAccountType(`Task type ${t}`);
  const officer = await makeTaskOfficer(`Officer${t}`);
  const adams = await makeMember({ lastName: `Adams${t}`, typeId: type.id });
  await makeMember({ lastName: `Dunn${t}`, typeId: type.id });
  const id = await arrangeTask(officer, {
    title: `Bring a photo ${t}`,
    typeId: type.id,
    dueIn: 4,
  });
  await finish(id, adams);

  await open(page, context, { officer, id });
  expect(await tabNames(page)).toEqual(["All", "Not yet due", "Done"]);
  await expect(tab(page, "All")).toContainText("2");
  await expect(tab(page, "Not yet due")).toContainText("1");
  await expect(tab(page, "Done")).toContainText("1");
  await expect(row(page, `Adams${t}`)).toContainText("Done");
  await expect(row(page, `Dunn${t}`)).toContainText("Not yet due");

  await click(tab(page, "Not yet due"));
  await expect(main(page).getByText(`Dunn${t}`)).toBeVisible();
  await expect(main(page).getByText(`Adams${t}`)).toHaveCount(0);
});

test("Confirm the Overdue tab shows only the overdue members, and the Waiting for approval and Done tabs show theirs", async ({
  context,
  page,
}, testInfo) => {
  const s = await formTask();
  await open(page, context, s);
  const shows = async (...lasts: string[]) => {
    for (const last of ["Adams", "Brown", "Dunn", "East"]) {
      await expect(
        main(page).getByText(`${last}${s.t}`),
        `${last} in this tab`,
      ).toHaveCount(lasts.includes(last) ? 1 : 0);
    }
  };

  await click(tab(page, "Overdue"));
  await shows("Dunn", "East");
  await shot(page, testInfo, "whos done overdue");
  await click(tab(page, "Waiting for approval"));
  await shows("Brown");
  await click(tab(page, "Done"));
  await shows("Adams");
  await click(tab(page, "All"));
  await shows("Adams", "Brown", "Dunn", "East");
});

test("Confirm each empty tab says so in its own words", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeTaskOfficer(`Officer${t}`);
  const alone = async (
    name: string,
    dueIn: number,
    how: "tick" | "form",
    arrange: (id: string, m: { id: string }) => Promise<void>,
  ) => {
    const other = await makeAccountType(`Type ${name} ${t}`);
    const m = await makeMember({ lastName: `${name}${t}`, typeId: other.id });
    const id = await arrangeTask(officer, {
      title: `${name} task ${t}`,
      typeId: other.id,
      dueIn,
      how,
    });
    await arrange(id, m);
    return id;
  };
  // Past due, and the only member hasn't done it.
  const overdue = await alone("Only", -3, "form", async () => {});
  // Past due, and the only member is waiting for approval.
  const waiting = await alone("Wait", -3, "form", (id, m) => submit(id, m));
  // Not yet due, and the only member has done it.
  const done = await alone("Done", 4, "tick", (id, m) => finish(id, m));

  await signIn(context, officer.email);
  await page.goto(`/tasks/${overdue}/members`);
  await click(tab(page, "Done"));
  await expect(main(page).getByText("None completed.")).toBeVisible();
  await click(tab(page, "Waiting for approval"));
  await expect(
    main(page).getByText("None waiting for approval."),
  ).toBeVisible();

  await page.goto(`/tasks/${waiting}/members`);
  await click(tab(page, "Overdue"));
  await expect(main(page).getByText("None overdue.")).toBeVisible();

  await page.goto(`/tasks/${done}/members`);
  await click(tab(page, "Not yet due"));
  await expect(main(page).getByText("None left to do.")).toBeVisible();
});

test("Confirm Download CSV on the Overdue tab gives a file of exactly the members shown, named for the task, the tab and today, says Downloaded, and a search narrows the file", async ({
  context,
  page,
}, testInfo) => {
  const s = await formTask();
  await open(page, context, s);
  await click(tab(page, "Overdue"));
  await expect(main(page).getByText(`Dunn${s.t}`)).toBeVisible();

  const fileName = new RegExp(
    `^sign-the-waiver-${s.t}-overdue-${FILE_DAY}\\.csv$`,
  );
  const [first] = await Promise.all([
    page.waitForEvent("download"),
    click(downloadButton(page)),
  ]);
  expect(first.suggestedFilename()).toMatch(fileName);
  await expect(
    page.getByText(`Downloaded ${first.suggestedFilename()}.`).first(),
  ).toBeVisible();
  const all = await readFileOf(first);
  expect(all.header).toEqual(["Member", "Status", "Done on", "Member status"]);
  expect(all.rows).toEqual([
    {
      Member: `Pat Dunn${s.t}`,
      Status: "Overdue",
      "Done on": "",
      "Member status": s.type.name,
    },
    {
      Member: `Pat East${s.t}`,
      Status: "Overdue",
      "Done on": "",
      "Member status": s.type.name,
    },
  ]);
  await shot(page, testInfo, "whos done downloaded");

  await page
    .getByRole("searchbox", { name: "Search members" })
    .fill(`Dunn${s.t}`);
  await expect(main(page).getByText(`East${s.t}`)).toHaveCount(0);
  const [narrowed] = await Promise.all([
    page.waitForEvent("download"),
    click(downloadButton(page)),
  ]);
  expect(narrowed.suggestedFilename()).toMatch(fileName);
  expect((await readFileOf(narrowed)).rows.map((r) => r.Member)).toEqual([
    `Pat Dunn${s.t}`,
  ]);
});

test("Confirm the All tab's file has every member with the table's status words, the day they did it and their account type", async ({
  context,
  page,
}) => {
  const s = await formTask();
  await open(page, context, s);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click(downloadButton(page)),
  ]);
  expect(download.suggestedFilename()).toMatch(
    new RegExp(`^sign-the-waiver-${s.t}-all-${FILE_DAY}\\.csv$`),
  );
  const file = await readFileOf(download);
  expect(file.rows.map((r) => [r.Member, r.Status])).toEqual([
    [`Pat Adams${s.t}`, "Done"],
    [`Pat Brown${s.t}`, "Waiting for approval"],
    [`Pat Dunn${s.t}`, "Overdue"],
    [`Pat East${s.t}`, "Overdue"],
  ]);
  expect(file.rows.map((r) => r["Done on"])).toEqual([
    expect.stringMatching(new RegExp(`^${FILE_DAY}$`)),
    "",
    "",
    "",
  ]);
  expect(file.rows.map((r) => r["Member status"])).toEqual(
    Array(4).fill(s.type.name),
  );
});

test("Confirm Download CSV and Edit task sit beside the title on desktop, 40px tall, and in a row of text buttons under the title on phones", async ({
  context,
  page,
}) => {
  const s = await formTask();
  await open(page, context, s);
  const title = (await page
    .getByRole("heading", { name: s.title, level: 1 })
    .boundingBox())!;
  const download = (await downloadButton(page).boundingBox())!;
  const edit = (await editTask(page).boundingBox())!;
  if (isPhone(page)) {
    expect(download.y).toBeGreaterThanOrEqual(title.y + title.height - 1);
    expect(Math.abs(download.y - edit.y)).toBeLessThan(8);
    // Text buttons, not the 36px icon the other downloads use on phones.
    expect(download.width).toBeGreaterThan(60);
    expect(edit.width).toBeGreaterThan(60);
  } else {
    const middle = (page.viewportSize()?.width ?? 0) / 2;
    expect(download.x).toBeGreaterThan(middle);
    expect(edit.x).toBeGreaterThan(middle);
    const centre = (b: { y: number; height: number }) => b.y + b.height / 2;
    expect(Math.abs(centre(download) - centre(title))).toBeLessThan(24);
    expect(Math.round(download.height)).toBe(40);
    expect(Math.round(edit.height)).toBe(40);
  }
});

test("Confirm the dues task's table has Download CSV and no Edit task", async ({
  context,
  page,
}) => {
  const t = tag();
  const type = await makeAccountType(`Task type ${t}`);
  const officer = await makeTaskOfficer(`Officer${t}`);
  await makeMember({ lastName: `Adams${t}`, typeId: type.id });
  const id = await arrangeTask(officer, {
    title: `Pay dues ${t}`,
    typeId: type.id,
    dueIn: 4,
    how: "dues",
  });
  await open(page, context, { officer, id });
  await expect(row(page, `Adams${t}`)).toContainText("Not yet due");
  await expect(downloadButton(page)).toBeVisible();
  await expect(editTask(page)).toHaveCount(0);
});

test("Confirm an officer with Create tasks but not Download CSVs sees the table and Edit task, and no Download CSV", async ({
  context,
  page,
}) => {
  const t = tag();
  const type = await makeAccountType(`Task type ${t}`);
  const officer = await makeTaskOfficer(`Officer${t}`, { download: false });
  await makeMember({ lastName: `Adams${t}`, typeId: type.id });
  const id = await arrangeTask(officer, {
    title: `Bring a photo ${t}`,
    typeId: type.id,
    dueIn: 4,
  });
  await open(page, context, { officer, id });
  await expect(row(page, `Adams${t}`)).toBeVisible();
  await expect(editTask(page)).toBeVisible();
  await expect(downloadButton(page)).toHaveCount(0);
});

test("Confirm someone with Download CSVs but not Create tasks sees no table and no Download CSV", async ({
  context,
  page,
}) => {
  const s = await formTask();
  const csvOnly = await makeCsvOnly(`Csv${s.t}`);
  await signIn(context, csvOnly.email);
  await page.goto(`/tasks/${s.id}/members`);
  await expect(main(page)).toBeVisible();
  await expect(downloadButton(page)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(`Adams${s.t}`);
});

test("Confirm the line under the task's title gives when and who it's for without counting members, which the All tab does", async ({
  context,
  page,
}, testInfo) => {
  const s = await formTask();
  await open(page, context, s);
  await expect(tab(page, "All")).toHaveText(/^All\s*4$/);
  await expect(main(page).getByText(/^Due .+ For /)).toBeVisible();
  await expect(main(page).getByText(/\b4 members\b/)).toHaveCount(0);
  await shot(page, testInfo, "whos done line under the title");
});
