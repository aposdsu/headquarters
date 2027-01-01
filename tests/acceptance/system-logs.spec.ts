import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { tag } from "./roster-helpers";
import {
  SEEDED,
  click,
  isPhone,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";
import {
  ago,
  cellOf,
  choose,
  columnsOf,
  look,
  headerOf,
  main,
  openLogs,
  openNarrowed,
  rowsOf,
  searchBox,
  seedChange,
  seedEmail,
  seedError,
  seedJob,
  seedSignIn,
  statusLabel,
  table,
} from "./system-logs-helpers";
import { heightOf, openWithoutScripts, topOf } from "./first-drawing-helpers";
import { expectHydrated } from "./people-import-helpers";
import {
  makeSystemAdmin,
  signInMember,
  signInAsSystemAdmin,
  asSystemAdmin,
  removeSystemAdminRow,
  test,
} from "./system-page-helpers";
import {
  PASSWORD,
  makeAdminWithPassword,
  newAddress,
} from "./system-admin-passwords-helpers";

// The Logs page at /system/logs: errors, sign-ins, emails, jobs and changes in
// one table, one tab for each kind plus All. Seeded entries carry a tag no
// other test uses and each test narrows the tab to it.
//
// Assumed labels: tabs named All, Changes, Errors, Sign-ins, Emails and Jobs;
// a searchbox "Search"; selects "Status", "Person" and "Dates" (the audit
// log's toolbar) with the Status choices "Any status", "Problems", then each
// status; a "View" menu; "Download CSV". An open entry is a panel beside the
// list showing the labels Status, Last seen, First seen, Times, Location,
// Error, App version, Page and Entry ID, a list headed "Changes before it
// started", and for errors the buttons "Mark as fixed" and "Open in PostHog".

needsDatabase();

// The app drops the year only for the current year in the chapter's time zone.
const HERE = Number(
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
  }).format(new Date()),
);
// Seeds sit in March/April, so before that date in the chapter's year they
// would be in the future (and sort above entries made now). Use the latest
// such year that keeps every seed at least ten days in the past.
const YEAR = Date.now() > Date.UTC(HERE, 3, 23) ? HERE : HERE - 1;
// The app adds the year to a time only when it isn't the current one.
const withYear = (text: string) =>
  YEAR === HERE ? text : text.replace(/^(\w+ \d+),/, `$1, ${YEAR},`);

const COLUMNS = {
  all: ["Time", "Status", "Kind", "Person", "Action", "Record", "Detail"],
  errors: ["Last seen", "Status", "Times", "Location", "Error", "First seen"],
  "sign-ins": ["Time", "Status", "Person", "Action", "Device"],
  emails: ["Time", "Status", "Email", "Recipients", "Detail"],
  jobs: ["Time", "Status", "Job", "Tries", "Detail"],
} as const;

const TAB_NAMES = {
  errors: "Errors",
  "sign-ins": "Sign-ins",
  emails: "Emails",
  jobs: "Jobs",
} as const;

const wide = (page: Parameters<typeof isPhone>[0]) =>
  test.skip(isPhone(page), "Tables are read on a computer.");

test("Confirm each tab of Logs has its own columns and entries, and All shows the kinds together", async ({
  page,
  context,
}, testInfo) => {
  wide(page);
  const t = tag();
  const admin = await makeSystemAdmin(undefined, { lastName: `Cols${t}` });
  try {
    await seedError({ message: `Boom ${t}` });
    await seedSignIn({ adminId: admin.id, status: "wrong-password" });
    await seedEmail({ kind: `Welcome ${t}`, status: "sent", recipients: 3 });
    await seedJob({ job: `Reminder ${t}`, status: "done", tries: 2 });
    await seedChange(`Switch ${t}`, new Date().toISOString());
    await signInAsSystemAdmin(context);

    for (const tab of ["errors", "sign-ins", "emails", "jobs"] as const) {
      await openLogs(page, tab);
      await expect(
        page.getByRole("tab", { name: TAB_NAMES[tab] }),
      ).toHaveAttribute("aria-selected", "true");
      expect(await columnsOf(page), `${tab} columns`).toEqual(COLUMNS[tab]);
      // The line under the heading names the time zone once.
      await expect(page.getByText(/\. Pacific time\.$/)).toBeVisible();
      await expect(page.getByText(/time time/)).toHaveCount(0);
    }

    await openLogs(page, "changes");
    for (const name of ["Time", "Person", "Action", "Record"]) {
      await expect(headerOf(page, name)).toBeVisible();
    }
    await expect(headerOf(page, "Kind")).toHaveCount(0);

    await openLogs(page, "all");
    expect(await columnsOf(page)).toEqual(COLUMNS.all);
    await searchBox(page).fill(t);
    for (const word of [
      `Boom ${t}`,
      `Cols${t}`,
      `Welcome ${t}`,
      `Reminder ${t}`,
      `Switch ${t}`,
    ]) {
      await expect(rowsOf(page, word).first()).toBeVisible();
    }

    // The default tab is All.
    await openLogs(page);
    expect(await columnsOf(page)).toEqual(COLUMNS.all);

    await openNarrowed(page, "emails", t);
    const email = rowsOf(page, `Welcome ${t}`);
    expect(await cellOf(page, email, "Recipients")).toBe("3");
    await openNarrowed(page, "jobs", t);
    expect(await cellOf(page, rowsOf(page, `Reminder ${t}`), "Tries")).toBe(
      "2",
    );
    await shot(page, testInfo, "logs-tabs");
  } finally {
    await removeSystemAdminRow(admin.id);
  }
});

test("Confirm Open, Failed and Locked out show as red labels and Waiting as an attention label, while what went well is plain text", async ({
  page,
  context,
}, testInfo) => {
  wide(page);
  const t = tag();
  const admin = await makeSystemAdmin(undefined, { lastName: `Look${t}` });
  try {
    await seedError({ message: `Open one ${t}`, status: "open" });
    await seedEmail({ kind: `Failed mail ${t}`, status: "failed" });
    await seedEmail({ kind: `Waiting mail ${t}`, status: "waiting" });
    await seedEmail({ kind: `Fine mail ${t}`, status: "sent" });
    await seedSignIn({ adminId: admin.id, status: "locked-out" });
    await signInAsSystemAdmin(context);

    await openNarrowed(page, "all", t);
    const open = statusLabel(rowsOf(page, `Open one ${t}`), "Open");
    const failed = statusLabel(rowsOf(page, `Failed mail ${t}`), "Failed");
    const locked = statusLabel(rowsOf(page, `Look${t}`), "Locked out");
    const waiting = statusLabel(rowsOf(page, `Waiting mail ${t}`), "Waiting");
    for (const l of [open, failed, locked, waiting])
      await expect(l).toBeVisible();
    const red = await look(open);
    expect(red.border, "Open has an outline").not.toBeNull();
    expect(await look(failed)).toEqual(red);
    expect(await look(locked)).toEqual(red);
    const attention = await look(waiting);
    expect(attention.border, "Waiting has an outline").not.toBeNull();
    expect(attention.color).not.toBe(red.color);
    expect(attention.border).not.toBe(red.border);

    // The email that went well is plain words: no outline, and the muted
    // text color rather than red or the attention color.
    const fine = rowsOf(page, `Fine mail ${t}`);
    const cell = await cellOf(page, fine, "Status");
    expect(cell).not.toBe("");
    const plain = await look(fine.getByText(cell, { exact: true }).first());
    expect(plain.border, "Sent has no outline").toBeNull();
    expect(plain.color).not.toBe(red.color);
    expect(plain.color).not.toBe(attention.color);
    await shot(page, testInfo, "logs-status-labels");
  } finally {
    await removeSystemAdminRow(admin.id);
  }
});

test("Confirm the Status filter's Problems is Open, Failed and Locked out together, and a single status, a person, a date range, a search and sorting each narrow a tab as in the audit log", async ({
  page,
  context,
}, testInfo) => {
  wide(page);
  const t = tag();
  const ana = await makeSystemAdmin(undefined, {
    firstName: "Ana",
    lastName: `Fil${t}`,
  });
  const ben = await makeSystemAdmin(undefined, {
    firstName: "Ben",
    lastName: `Fil${t}`,
  });
  try {
    await seedError({ message: `Err ${t}`, status: "open" });
    await seedEmail({ kind: `Mail failed ${t}`, status: "failed" });
    await seedEmail({ kind: `Mail waiting ${t}`, status: "waiting" });
    await seedEmail({ kind: `Mail sent ${t}`, status: "sent" });
    await seedJob({ job: `Job failed ${t}`, status: "failed" });
    await seedSignIn({ adminId: ana.id, status: "locked-out" });
    await seedSignIn({
      adminId: ana.id,
      status: "signed-in",
      at: `${YEAR}-04-10T10:00:00Z`,
    });
    await seedSignIn({
      adminId: ben.id,
      status: "wrong-code",
      at: `${YEAR}-04-12T10:00:00Z`,
    });
    await signInAsSystemAdmin(context);

    await openNarrowed(page, "all", t);
    await choose(page, "Status", "Problems");
    for (const w of [
      `Err ${t}`,
      `Mail failed ${t}`,
      `Job failed ${t}`,
      `Fil${t}`,
    ]) {
      await expect(rowsOf(page, w).first()).toBeVisible();
    }
    await expect(rowsOf(page, `Mail waiting ${t}`)).toHaveCount(0);
    await expect(rowsOf(page, `Mail sent ${t}`)).toHaveCount(0);
    await shot(page, testInfo, "logs-problems");

    await choose(page, "Status", "Waiting");
    await expect(rowsOf(page, `Mail waiting ${t}`)).toHaveCount(1);
    await expect(rowsOf(page, `Mail failed ${t}`)).toHaveCount(0);
    await choose(page, "Status", "Any status");

    await openNarrowed(page, "sign-ins", `Fil${t}`);
    await expect(rowsOf(page, `Fil${t}`)).toHaveCount(3);
    await choose(page, "Person", `Ben Fil${t}`);
    await expect(rowsOf(page, `Fil${t}`)).toHaveCount(1);
    await choose(page, "Person", "Any person");
    await expect(rowsOf(page, `Fil${t}`)).toHaveCount(3);
    await choose(page, "Status", "Locked out");
    await expect(rowsOf(page, `Fil${t}`)).toHaveCount(1);
    await choose(page, "Status", "Any status");
    await expect(rowsOf(page, `Fil${t}`)).toHaveCount(3);

    const times = async () => {
      const out: string[] = [];
      for (const r of await rowsOf(page, `Fil${t}`).all())
        out.push(await cellOf(page, r, "Time"));
      return out;
    };
    await expect(headerOf(page, "Time")).toHaveAttribute(
      "aria-sort",
      "descending",
    );
    await expect(rowsOf(page, `Fil${t}`)).toHaveCount(3);
    const newestFirst = await times();
    expect(newestFirst).toHaveLength(3);
    await click(headerOf(page, "Time").getByRole("button").first());
    await expect(headerOf(page, "Time")).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
    await expect.poll(times).toEqual([...newestFirst].reverse());

    await openLogs(page, "sign-ins");
    await searchBox(page).fill(`nobody-${t}`);
    await expect(main(page).getByText("No sign-ins match")).toBeVisible();
    await expect(
      main(page).getByText("Try another word, or fewer filters."),
    ).toBeVisible();
    await click(
      main(page).getByRole("button", { name: "Clear filters" }).last(),
    );
    await expect(searchBox(page)).toHaveValue("");

    await openLogs(page, "errors");
    await expect(
      main(page).getByRole("button", { name: "View" }),
    ).toBeVisible();
  } finally {
    await removeSystemAdminRow(ana.id);
    await removeSystemAdminRow(ben.id);
  }
});

test("Confirm the same error is one line with its count, first seen and last seen", async ({
  page,
  context,
}, testInfo) => {
  wide(page);
  const t = tag();
  await seedError({
    message: `Flood ${t}`,
    times: 4812,
    firstSeen: `${YEAR}-04-10T10:00:00Z`,
    lastSeen: `${YEAR}-04-12T16:41:00Z`,
  });
  await signInAsSystemAdmin(context);
  await openNarrowed(page, "errors", t);
  const row = rowsOf(page, `Flood ${t}`);
  await expect(row).toHaveCount(1);
  expect(await cellOf(page, row, "Times")).toMatch(/^4,?812$/);
  expect(await cellOf(page, row, "First seen")).toBe(
    withYear("Apr 10, 3:00 AM"),
  );
  expect(await cellOf(page, row, "Last seen")).toBe(
    withYear("Apr 12, 9:41 AM"),
  );
  await shot(page, testInfo, "logs-error-counted");
});

test("Confirm an error opens beside the list with its details and lists the three changes just before it started, and a failed email or job lists them too and says whether it will be tried again", async ({
  page,
  context,
}, testInfo) => {
  wide(page);
  const t = tag();
  const started = new Date(Date.now() - 3_600_000).toISOString();
  for (const [i, n] of ["one", "two", "three", "four"].entries()) {
    await seedChange(`Before ${n} ${t}`, ago(1 + i * 0.01 + 0.5));
  }
  await seedChange(`After ${t}`, new Date().toISOString());
  await seedError({
    message: `Sign-ups broke ${t}`,
    location: "app/sign-up/page.tsx:17",
    appVersion: `v${t}`,
    page: `/sign-up/${t}`,
    firstSeen: started,
    lastSeen: started,
    times: 6,
  });
  const failedAt = started;
  await seedEmail({
    kind: `Reminder mail ${t}`,
    status: "failed",
    detail: "Gmail refused it",
    willRetry: true,
    at: failedAt,
  });
  await seedJob({
    job: `Backup ${t}`,
    status: "failed",
    detail: "Out of space",
    willRetry: false,
    at: failedAt,
  });
  await signInAsSystemAdmin(context);

  await openNarrowed(page, "errors", t);
  await click(rowsOf(page, `Sign-ups broke ${t}`).getByRole("cell").first());
  for (const label of [
    "Status",
    "Last seen",
    "First seen",
    "Times",
    "Location",
    "Error",
    "App version",
    "Page",
    "Entry ID",
  ]) {
    await expect(page.getByText(label, { exact: true }).last()).toBeVisible();
  }
  for (const value of [
    `Sign-ups broke ${t}`,
    "app/sign-up/page.tsx:17",
    `v${t}`,
    `/sign-up/${t}`,
  ]) {
    await expect(page.getByText(value).last()).toBeVisible();
  }
  const before = page
    .getByRole("heading", { name: "Changes before it started" })
    .locator("..");
  await expect(before).toBeVisible();
  for (const n of ["one", "two", "three"]) {
    await expect(before.getByText(`Before ${n} ${t}`)).toBeVisible();
  }
  await expect(before.getByText(`Before four ${t}`)).toHaveCount(0);
  await expect(before.getByText(`After ${t}`)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Mark as fixed" }),
  ).toBeVisible();
  const posthog = page.getByRole("link", { name: "Open in PostHog" });
  await expect(posthog).toBeVisible();
  expect(await posthog.getAttribute("href")).toMatch(/^https?:\/\//);
  await shot(page, testInfo, "logs-error-open");

  await openNarrowed(page, "emails", t);
  await click(rowsOf(page, `Reminder mail ${t}`).getByRole("cell").first());
  const eh = page
    .getByRole("heading", { name: "Changes before it started" })
    .locator("..");
  await expect(eh.getByText(new RegExp(`Before \\w+ ${t}`))).toHaveCount(3);
  await expect(page.getByText(/will be tried again/i)).toBeVisible();
  await expect(
    page.getByText(/(won['’]t|will not) be tried again/i),
  ).toHaveCount(0);

  await page.keyboard.press("Escape");
  await openNarrowed(page, "jobs", t);
  await click(rowsOf(page, `Backup ${t}`).getByRole("cell").first());
  const jh = page
    .getByRole("heading", { name: "Changes before it started" })
    .locator("..");
  await expect(jh.getByText(new RegExp(`Before \\w+ ${t}`))).toHaveCount(3);
  await expect(
    page.getByText(/(won['’]t|will not) be tried again/i),
  ).toBeVisible();
});

test("Confirm a wrong password at the system admin sign-in appears in Sign-ins as Failed with the device, and nothing typed and no network address anywhere in Logs", async ({
  page,
  context,
  browser,
}, testInfo) => {
  wide(page);
  const admin = await makeAdminWithPassword("Quinn");
  const typed = `wrong-${randomUUID()}-pw`;
  const address = "198.51.100.77";
  try {
    const fresh = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
      extraHTTPHeaders: { "x-forwarded-for": address },
    });
    try {
      const p = await fresh.newPage();
      await p.goto("/system/sign-in");
      await p.getByLabel("Email").fill(admin.email);
      await p.getByLabel("Password", { exact: true }).fill(typed);
      await click(p.getByRole("button", { name: "Sign in", exact: true }));
      // The address is already this one before the press, so only the refusal
      // shows the try reached the server: closing sooner cuts it off.
      await expect(p.getByText("Incorrect email or password.")).toBeVisible();
    } finally {
      await fresh.close();
    }
    await signInAsSystemAdmin(context);
    await openNarrowed(page, "sign-ins", admin.full);
    const row = rowsOf(page, admin.full).first();
    await expect(statusLabel(row, "Failed")).toBeVisible();
    expect(await cellOf(page, row, "Device")).toMatch(/Chrome/);
    for (const tabName of ["sign-ins", "all"] as const) {
      await openNarrowed(page, tabName, admin.full);
      const text = await main(page).innerText();
      expect(text).not.toContain(typed);
      expect(text).not.toContain(address);
      expect(text).not.toContain(PASSWORD);
    }
    await click(rowsOf(page, admin.full).first().getByRole("cell").first());
    const panel = await page.locator("body").innerText();
    expect(panel).not.toContain(typed);
    expect(panel).not.toContain(address);
    await shot(page, testInfo, "logs-sign-in-failed");
  } finally {
    await removeSystemAdminRow(admin.id);
  }
});

test("Confirm Download CSV holds only the open tab's matching entries", async ({
  page,
  context,
}, testInfo) => {
  wide(page);
  const t = tag();
  await seedError({ message: `Csv one ${t}`, times: 2 });
  await seedError({ message: `Csv two ${t}` });
  await seedError({ message: `Other ${tag()}` });
  await seedEmail({ kind: `Csv mail ${t}`, status: "failed" });
  await signInAsSystemAdmin(context);
  await openNarrowed(page, "errors", `Csv one ${t}`);
  // The search applies after a short pause; download only once the list has narrowed.
  await expect(rowsOf(page, `Csv two ${t}`)).toHaveCount(0);
  const download = page.waitForEvent("download");
  await click(main(page).getByRole("button", { name: "Download CSV" }));
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.csv$/);
  const text = (await readFile((await file.path())!, "utf8")).replace(
    /^\uFEFF/,
    "",
  );
  const lines = text.trim().split(/\r?\n/);
  for (const c of [
    "Last seen",
    "Status",
    "Times",
    "Location",
    "Error",
    "First seen",
  ]) {
    expect(lines[0], `header has ${c}`).toContain(c);
  }
  expect(text).toContain(`Csv one ${t}`);
  expect(text).not.toContain(`Csv two ${t}`);
  expect(text).not.toContain(`Csv mail ${t}`);
  expect(lines).toHaveLength(2);
  await shot(page, testInfo, "logs-csv");
});

test("Confirm only a system admin can open Logs, and Logs is in their menu and, on a phone, among the tabs", async ({
  page,
  context,
}, testInfo) => {
  for (const become of [
    async () => signInMember(context, { admin: true }),
    async () => signIn(context, SEEDED.plain),
    async () => signIn(context, SEEDED.exec),
  ]) {
    await context.clearCookies();
    await become();
    const res = await page.goto("/system/logs");
    expect(res?.status()).toBe(404);
    await expect(
      page.getByRole("heading", { level: 1, name: "Logs" }),
    ).toHaveCount(0);
  }
  await context.clearCookies();
  await asSystemAdmin(page, async () => {
    if (isPhone(page)) {
      const tabs = page.getByRole("navigation", { name: "Main pages" });
      await expect(tabs.getByRole("link", { name: "Logs" })).toBeVisible();
    }
    const menu = await openMenu(page);
    const link = menu.getByRole("link", { name: "Logs", exact: true });
    await expect(link).toBeVisible();
    await click(link);
    await expect(page).toHaveURL(/\/system\/logs/);
    await expect(
      main(page).getByRole("heading", { level: 1, name: "Logs" }),
    ).toBeVisible();
    await shot(page, testInfo, "logs-menu");
  });
});

test("Confirm on a phone each entry is a row with its status, detail, person and time, and the tabs scroll sideways", async ({
  page,
  context,
}, testInfo) => {
  test.skip(!isPhone(page), "The phone layout.");
  const t = tag();
  await seedEmail({
    kind: `Phone mail ${t}`,
    status: "failed",
    detail: `Detail ${t}`,
  });
  await signInAsSystemAdmin(context);
  await openLogs(page, "emails");
  await searchBox(page).fill(t);
  await expect(table(page)).toHaveCount(0);
  const row = main(page)
    .getByRole("listitem")
    .or(main(page).getByRole("button"))
    .filter({ hasText: `Phone mail ${t}` })
    .first();
  await expect(row).toContainText("Failed");
  await expect(row).toContainText(`Detail ${t}`);
  const tabs = page.getByRole("tablist");
  expect(
    await tabs.evaluate(
      (el) =>
        el.scrollWidth > el.clientWidth ||
        getComputedStyle(el).overflowX !== "visible",
    ),
  ).toBe(true);
  await shot(page, testInfo, "logs-phone");
});

test("Confirm Logs is drawn with each width's own layout, filters and View menu before the page's scripts run", async ({
  page,
  context,
}) => {
  test.skip(isPhone(page), "It sets each screen width itself.");
  const t = tag();
  for (const n of [1, 2, 3]) {
    await seedEmail({
      kind: `Drawn ${t} ${n}`,
      status: "sent",
      detail: `Note ${t}`,
    });
  }
  await signInAsSystemAdmin(context);

  // Phones get rows and no View menu; tablets and computers a table and View.
  const screens = [
    { width: 390, table: 0, rows: 3, view: 0 },
    { width: 820, table: 1, rows: 0, view: 1 },
    { width: 1280, table: 1, rows: 0, view: 1 },
  ];
  for (const { width, ...expected } of screens) {
    const { tab, runScripts } = await openWithoutScripts(
      context,
      `/system/logs?q=${t}`,
      width,
    );
    const rows = main(tab)
      .getByRole("listitem")
      .getByRole("button")
      .filter({ hasText: `Note ${t}` });
    const first = expected.table ? rowsOf(tab, t).first() : rows.first();
    const shown = async () => ({
      table: await main(tab).getByRole("table").count(),
      columns: await main(tab).getByRole("columnheader").allInnerTexts(),
      rows: await rows.count(),
      search: await searchBox(tab).count(),
      selects: await Promise.all(
        ["Status", "Person", "Dates"].map((name) =>
          main(tab).getByRole("combobox", { name, exact: true }).count(),
        ),
      ),
      view: await main(tab)
        .getByRole("button", { name: "View", exact: true })
        .count(),
    });

    // The page's content arrives after its frame.
    await expect(searchBox(tab)).toBeVisible();
    const drawn = await shown();
    expect(drawn, `first drawing at ${width}`).toMatchObject({
      ...expected,
      search: 1,
      selects: [1, 1, 1],
    });
    const drawnAt = await topOf(first);

    runScripts();
    await expectHydrated(searchBox(tab));
    await expect
      .poll(shown, { message: `loaded page at ${width}` })
      .toEqual(drawn);
    expect(Math.abs((await topOf(first)) - drawnAt)).toBeLessThanOrEqual(1);
    await tab.close();
  }
});

test("Confirm a long Logs page on a phone draws 30 rows before the scripts run, holds room only for the rest, and then shows them all without the page buttons jumping far", async ({
  page,
  context,
}) => {
  test.skip(!isPhone(page), "The phone layout.");
  const t = tag();
  // More than one page of 50, so the page buttons follow the rows.
  for (let n = 0; n < 55; n++) {
    await seedEmail({
      kind: `Long ${t} ${n}`,
      status: "sent",
      detail: `Note ${t}`,
    });
  }
  await signInAsSystemAdmin(context);

  const { tab, runScripts } = await openWithoutScripts(
    context,
    `/system/logs?q=${t}`,
  );
  const rows = main(tab)
    .getByRole("listitem")
    .getByRole("button")
    .filter({ hasText: `Note ${t}` });
  const pager = main(tab).getByRole("combobox", { name: "Rows per page" });
  await expect(pager).toBeVisible();
  await expect(rows.first()).toBeVisible();

  const drawn = await rows.count();
  expect.soft(drawn, "rows drawn before the scripts run").toBe(30);
  const pagerAt = await topOf(pager);
  const last = rows.last();
  const gap = pagerAt - (await topOf(last)) - (await heightOf(last));
  // A phone's row is under 90px; 100px more covers the space around the list.
  expect
    .soft(gap, "blank space between the last row and the page buttons")
    .toBeLessThanOrEqual((50 - drawn) * 90 + 100);

  runScripts();
  await expectHydrated(searchBox(tab));
  await expect(rows).toHaveCount(50);
  // The room held is a guess at the rows' height, so allow some movement.
  expect(
    Math.abs((await topOf(pager)) - pagerAt),
    "how far the page buttons move when the rest of the rows arrive",
  ).toBeLessThanOrEqual(600);
  await tab.close();
});

const phoneRow = (page: Parameters<typeof isPhone>[0], word: string) =>
  main(page)
    .getByRole("listitem")
    .or(main(page).getByRole("button"))
    .filter({ hasText: word })
    .first();

test("Confirm on a phone a Sign-ins row shows its action and its device, and the action and device are apart in the words a screen reader reads", async ({
  page,
  context,
}, testInfo) => {
  test.skip(!isPhone(page), "The phone layout.");
  const t = tag();
  const admin = await makeSystemAdmin(undefined, { lastName: `Phone${t}` });
  try {
    await seedSignIn({
      adminId: admin.id,
      status: "signed-in",
      action: "Signed in",
      device: "Windows, Chrome",
    });
    await signInAsSystemAdmin(context);
    await openLogs(page, "sign-ins");
    await searchBox(page).fill(`Phone${t}`);
    await expect(table(page)).toHaveCount(0);
    const row = phoneRow(page, `Phone${t}`);
    await expect(row).toBeVisible();
    await expect(row.getByText("Signed in").first()).toBeVisible();
    await expect(row.getByText("Windows, Chrome").first()).toBeVisible();
    // The status line reads exactly "Signed in · Windows, Chrome": the status
    // once, never "Signed in · Signed in". The "·" is drawn, not read; a
    // screen reader gets a comma there instead.
    const line = row
      .locator("span")
      .filter({ hasText: "Windows, Chrome" })
      .first();
    const drawn = await line.evaluate((el) => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelectorAll(".sr-only").forEach((n) => n.remove());
      return copy.textContent!.replace(/\s+/g, " ").trim();
    });
    expect(drawn).toBe("Signed in · Windows, Chrome");
    const read = await line.evaluate((el) => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("[aria-hidden]").forEach((n) => n.remove());
      return copy.textContent!.replace(/\s+/g, " ").trim();
    });
    expect(read).toBe("Signed in, Windows, Chrome");
    await shot(page, testInfo, "logs-phone-sign-in");
  } finally {
    await removeSystemAdminRow(admin.id);
  }
});
