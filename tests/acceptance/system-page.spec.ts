import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { checkAccessibility, expect } from "../support/test";
import {
  addSentEmails,
  addStoredFiles,
  asSystemAdmin,
  neonReads,
  setBackups,
  setNeon,
  setJobCalls,
  signInMember,
  test,
} from "./system-page-helpers";
import { expectInfoButton, expectNextTo } from "./tooltip-helpers";
import {
  click,
  control,
  expectMenuOrder,
  expectNotInMenu,
  heading,
  link,
  openMenu,
  shot,
} from "./shell-helpers";

// The System page at /system: the database's hours and data transfer, the last
// backup, and the links to usage elsewhere. Neon is faked (fake-neon-server.ts,
// reached through NEON_API_URL); its state and the backups table are shared, so
// the tests that change them hold a lock (system-page-helpers.ts).
//
// Assumptions the build must meet:
// - The page's h1 is "System". The system admin sees it in the system shell; a
//   chapter admin given "see the System page" sees it in the chapter shell,
//   with "System" in the menu's Admin group. Anyone else is refused (not found).
// - Meters have role="meter" and the words in aria-valuetext, e.g. "Compute
//   hours, 71.3 of 100 used, within limit", "..., runs out early" or "...,
//   limit reached"; the data
//   transfer meter is named "Data transfer" and measured against 5 GB.
// - Data on pace to pass 5 GB, but not there yet, reads as the hours do: "runs
//   out early" in the meter's words, "Runs out <Mar 18> at this pace" in place
//   of "Resets ...", and a "Data transfer runs out <Mar 18>" link to #database
//   in what needs a look. The day is the chapter's.
// - The header's line reads "Usage numbers as of <time>. They don't update on
//   their own." with a "Refresh numbers" button; Neon is read when the page
//   opens and on "Refresh numbers", never on a timer. Pressing it changes the
//   time and a screen reader says "Usage numbers refreshed."
// - Under it, "What needs a look": "Everything is within its limit." when all
//   is well, otherwise a line saying how many things need a look with a link to
//   each ("Compute hours run out <date>", "Backup overdue", "Neon couldn't be
//   read" is a link whose text contains "Couldn't read").
// - Neon failing shows "Couldn't read", "Neon didn't answer. The rest of this
//   page still works." and a "Try again" button or link; the Backups box and
//   the links still show.
// - The Backups box reads "Last backup <Thu, Mar 18, 3:12 AM>" with "30 hours
//   ago" under it; past 48 hours a danger "Overdue" label shows and the line
//   reads "52 hours ago"; with no backup at all it reads "No backup yet" with
//   "The first one runs tonight at <time>." and no Overdue label.
// - "PostHog" and "Vercel" are link rows that open in a new tab.

const withinLimit = {
  hours: 71.3,
  periodDaysAgo: 25,
  transferBytes: 1_000_000_000,
};
const runsOutEarly = { hours: 90, periodDaysAgo: 10 };

const meter = (page: Page, name: RegExp) => page.getByRole("meter", { name });

/**
 * The day `daysAhead` days after the page was read, as "Mar 18" in the
 * chapter's time zone, as a pattern. The page was read between `since` and now,
 * so when that spans midnight either day matches.
 */
async function chapterDays(since: number, daysAhead: number) {
  const { rows } = await getDb().$client.query(
    "select value from chapter_settings where name = 'timeZone'",
  );
  const format = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: (rows[0]?.value as string) || "America/Los_Angeles",
  });
  const ahead = daysAhead * 86_400_000;
  const days = [since - 60_000, Date.now() + 60_000].map((at) =>
    format.format(at + ahead),
  );
  return `(?:${[...new Set(days)].join("|")})`;
}
const refused = async (page: Page, path = "/system") => {
  const res = await page.goto(path);
  const text = (await page.locator("body").innerText()).toLowerCase();
  expect(
    [403, 404].includes(res?.status() ?? 0) ||
      /not found|don.t have permission|no permission/.test(text),
    `${path} is refused`,
  ).toBe(true);
  await expect(
    page.getByRole("heading", { level: 1, name: "System" }),
  ).toHaveCount(0);
};

/**
 * For the system admin, whose summary also lists jobs that keep failing, which
 * other specs may leave behind: all is well, or that's the one thing listed.
 */
async function expectNothingElseNeedsALook(page: Page) {
  const well = page.getByText("Everything is within its limit.");
  const oneThing = page.getByText("1 thing needs a look");
  await expect(well.or(oneThing)).toBeVisible();
  if (await oneThing.isVisible())
    await expect(
      page.getByRole("link", {
        name: /^(1 job keeps|\d+ jobs keep) failing$/,
      }),
    ).toBeVisible();
}

async function expectDatabaseWithinLimit(page: Page) {
  await expect(
    page.getByRole("heading", { level: 1, name: "System" }),
  ).toBeVisible();
  await expect(page.getByText("Neon free plan")).toBeVisible();
  await expect(meter(page, /Compute hours/)).toHaveAttribute(
    "aria-valuetext",
    /Compute hours, 71\.3 of 100 used, within limit/,
  );
  await expect(meter(page, /Data transfer/)).toHaveAttribute(
    "aria-valuetext",
    /Data transfer, .* of 5 GB used, within limit/,
  );
  await expect(page.getByText("Within limit").first()).toBeVisible();
  await expect(page.getByText(/Resets /).first()).toBeVisible();
}

test("Confirm the system admin sees the database meters, the last backup and the usage links on the System page", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(60_000);
  await setNeon(withinLimit);
  await setBackups([30]);
  await asSystemAdmin(page, async () => {
    await expectDatabaseWithinLimit(page);
    await expect(
      page.getByText(
        /^Usage numbers as of \d{1,2}:\d\d [AP]M\. They don't update on their own\.$/,
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Refresh numbers" }),
    ).toBeVisible();
    await expect(page.getByText(/Read when you opened this page/)).toHaveCount(
      0,
    );
    await expect(control(page, "Read again")).toHaveCount(0);
    await expectNothingElseNeedsALook(page);
    await expect(
      page.getByText(/Last backup \w{3}, \w{3} \d{1,2}, \d{1,2}:\d\d [AP]M/),
    ).toBeVisible();
    await expect(page.getByText("30 hours ago", { exact: true })).toBeVisible();
    for (const name of ["PostHog", "Vercel"]) {
      await expect(
        page.getByRole("link", { name: new RegExp(name) }),
      ).toHaveAttribute("target", "_blank");
    }
    await checkAccessibility(page);
    await shot(page, testInfo, "system-admin-sees-meters");
  });
});

test("Confirm the PostHog link under Usage elsewhere goes to PostHog's US site", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(60_000);
  await asSystemAdmin(page, async () => {
    await expect(page.getByRole("link", { name: /PostHog/ })).toHaveAttribute(
      "href",
      /^https:\/\/us\.posthog\.com\/?$/,
    );
    await shot(page, testInfo, "posthog-link");
  });
});

test("Confirm a month on pace to run out shows Runs out early with the date, the paid plan's cost, and a link to it in what needs a look", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  // 4 of 5 GB ten days into the period, so data is running out early too.
  await setNeon({ ...runsOutEarly, transferBytes: 4_000_000_000 });
  await setBackups([30]);
  await signInMember(context, { admin: true, grant: true });
  const opened = Date.now();
  await page.goto("/system");

  await expect(meter(page, /Compute hours/)).toHaveAttribute(
    "aria-valuetext",
    /Compute hours, 90 of 100 used, runs out early/,
  );
  await expect(meter(page, /Data transfer/)).toHaveAttribute(
    "aria-valuetext",
    /Data transfer, .* of 5 GB used, runs out early/,
  );
  await expect(
    page.getByText("Runs out early", { exact: true }).first(),
  ).toBeVisible();
  // 90 of 100 hours in 10 days run out 10/9 days from now, and 4 of 5 GB run
  // out 2.5 days from now, so the two are never on the same day.
  const hoursDay = await chapterDays(opened, 10 / 9);
  const dataDay = await chapterDays(opened, 2.5);
  for (const day of [hoursDay, dataDay])
    await expect(
      page.getByText(new RegExp(`Runs out ${day} at this pace`)),
    ).toBeVisible();
  await expect(box(page, "Database").getByText(/Resets /)).toHaveCount(0);
  const dataLink = page.getByRole("link", {
    name: new RegExp(`Data transfer runs out ${dataDay}`),
  });
  await expect(dataLink).toHaveAttribute("href", /#database$/);
  await expect(
    page.getByText(
      /The paid plan would cost about \$\d+\.\d\d for the rest of [A-Z][a-z]+\./,
    ),
  ).toBeVisible();
  await expect(page.getByText(/need(s)? a look/)).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Compute hours run out \w{3} \d{1,2}/ }),
  ).toBeVisible();
  await expect(page.getByText("Everything is within its limit.")).toHaveCount(
    0,
  );
  await checkAccessibility(page);
  await shot(page, testInfo, "runs-out-early");
  // The bar takes the danger fill, checked in dark mode: in light mode it is the
  // same red as danger text, so only dark tells the two apart.
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(meter(page, /Compute hours/).locator("> div")).toHaveCSS(
    "background-color",
    "rgb(248, 81, 73)",
  );
});

test("Confirm the Runs out early label has an info button that explains it on hover, focus, click and Enter, and a meter within its limit has none", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setNeon(runsOutEarly);
  await setBackups([30]);
  await signInMember(context, { admin: true, grant: true });
  await page.goto("/system");

  const label = page.getByText("Runs out early", { exact: true });
  const button = page.getByRole("button", {
    name: "About Runs out early",
    exact: true,
  });
  await expectNextTo(label, button);
  await expectInfoButton(page, testInfo, {
    button,
    text: "At this month's pace, the free limit runs out before it resets.",
    shotName: "about-runs-out-early",
    outside: page.getByRole("heading", { level: 1, name: "System" }),
  });

  // Nothing runs out, so there is no label and nothing to explain.
  await setNeon(withinLimit);
  await page.reload();
  await expect(meter(page, /Compute hours/)).toHaveAttribute(
    "aria-valuetext",
    /within limit/,
  );
  await expect(label).toHaveCount(0);
  await expect(button).toHaveCount(0);
});

test("Confirm an admin given 'see the System page' finds System in the Admin menu group and reaches the page from it", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setNeon(withinLimit);
  await setBackups([30]);
  await signInMember(context, { admin: true, grant: true });
  await page.goto("/");
  const menu = await openMenu(page);
  await expectMenuOrder(page, menu, [heading("Admin"), link("System")]);
  await click(menu.getByRole("link", { name: "System", exact: true }));
  await expect(page).toHaveURL(/\/system$/);
  await expectDatabaseWithinLimit(page);
  await shot(page, testInfo, "granted-admin-system");
});

test("Confirm an admin without the grant, an admin whose admin role was removed, and a plain member are refused and see no System menu entry", async ({
  page,
  context,
}) => {
  for (const who of [
    { admin: true },
    { grant: "removed-admin" as const },
    {},
  ]) {
    await context.clearCookies();
    await signInMember(context, who);
    await refused(page);
    await page.goto("/");
    const menu = await openMenu(page);
    await expectNotInMenu(page, menu, [link("System")]);
  }
});

test("Confirm when Neon doesn't answer, the meters say Couldn't read with Try again, the backups and links still show, and Try again reads it", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setNeon({ ...withinLimit, mode: "500" });
  await setBackups([30]);
  await signInMember(context, { admin: true, grant: true });
  await page.goto("/system");

  await expect(page.getByText("Couldn't read").first()).toBeVisible();
  await expect(
    page
      .getByText("Neon didn't answer. The rest of this page still works.")
      .first(),
  ).toBeVisible();
  await expect(meter(page, /Compute hours/)).toHaveCount(0);
  await expect(page.getByText(/Last backup /)).toBeVisible();
  await expect(page.getByText("30 hours ago", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /Vercel/ })).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Couldn.t read/ }).first(),
  ).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "neon-down");

  await setNeon({ mode: "ok" });
  await click(control(page, "Try again").first());
  await expectDatabaseWithinLimit(page);
});

for (const mode of ["malformed", "hang"] as const) {
  test(`Confirm a Neon that ${mode === "hang" ? "never answers" : "answers nonsense"} still lets the page load with Couldn't read and the backups`, async ({
    page,
    context,
    shared,
  }) => {
    void shared;
    test.setTimeout(30_000);
    await setNeon({ ...withinLimit, mode });
    await setBackups([30]);
    await signInMember(context, { admin: true, grant: true });
    await page.goto("/system", { timeout: 25_000 });
    await expect(page.getByText("Couldn't read").first()).toBeVisible();
    await expect(page.getByText(/Last backup /)).toBeVisible();
  });
}

test("Confirm a backup over 48 hours old shows Overdue with its hours, and no backup at all shows No backup yet and when the first runs, not Overdue", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setNeon(withinLimit);
  await signInMember(context, { admin: true, grant: true });

  await setBackups([52]);
  await page.goto("/system");
  await expect(page.getByText("Overdue", { exact: true })).toBeVisible();
  await expect(page.getByText("52 hours ago", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Backup overdue/ }),
  ).toBeVisible();
  await shot(page, testInfo, "backup-overdue");

  await setBackups([]);
  await page.goto("/system");
  await expect(page.getByText("No backup yet", { exact: true })).toBeVisible();
  await expect(
    page.getByText(/^The first one runs tonight at \d{1,2}:\d\d [AP]M\.$/),
  ).toBeVisible();
  await expect(page.getByText("Overdue", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Backup overdue/ })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "System" }),
  ).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "no-backup-yet");
});

test("Confirm Neon is read when the page opens and on Refresh numbers, and never while the page sits open", async ({
  page,
  context,
  shared,
}) => {
  void shared;
  await setNeon(withinLimit);
  await setBackups([30]);
  await signInMember(context, { admin: true, grant: true });
  // Other specs open the page too, so the fake's counter can rise for reasons
  // of their own: it must rise by at least one here, and the "never in the
  // background" half is read from the browser's own network traffic.
  const before = await neonReads();
  // A clock the test can move, so a check on a timer fires without waiting.
  await page.clock.install();
  await page.goto("/system");
  await expect(meter(page, /Compute hours/)).toHaveAttribute(
    "aria-valuetext",
    /71\.3 of 100 used/,
  );
  expect(await neonReads()).toBeGreaterThanOrEqual(before + 1);

  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  // Requests are reported in the order they start, so once one of the test's
  // own shows up, any a timer started is already listed. The clock moves twice:
  // a timer that waits on something before asking is caught by the second.
  const markers: string[] = [];
  for (const round of [1, 2]) {
    await page.clock.fastForward("10:00");
    const marker = new URL(`/?after-idle-${round}`, page.url()).href;
    markers.push(marker);
    await page.evaluate((url) => fetch(url), marker);
    await expect.poll(() => requests).toContain(marker);
  }
  expect(requests, "the open page makes no requests on its own").toEqual(
    markers,
  );

  const beforeAgain = await neonReads();
  await setNeon({ hours: 72.1 });
  await click(page.getByRole("button", { name: "Refresh numbers" }));
  await expect(meter(page, /Compute hours/)).toHaveAttribute(
    "aria-valuetext",
    /72\.1 of 100 used/,
  );
  expect(await neonReads()).toBeGreaterThanOrEqual(beforeAgain + 1);
});

test("Confirm pressing Refresh numbers changes the time the numbers are as of and has a screen reader hear Usage numbers refreshed.", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  // The time shows minutes, so the change can take up to a minute to show.
  test.setTimeout(150_000);
  await setNeon(withinLimit);
  await setBackups([30]);
  await asSystemAdmin(page, async () => {
    const line = page.getByText(/^Usage numbers as of /);
    await expect(line).toBeVisible();
    const first = await line.innerText();
    const refresh = page.getByRole("button", { name: "Refresh numbers" });
    await click(refresh);
    await expect(
      page
        .locator('[aria-live], [role="status"], [role="alert"]')
        .filter({ hasText: "Usage numbers refreshed." })
        .first(),
    ).toBeAttached();
    await shot(page, testInfo, "numbers-refreshed");
    await expect
      .poll(
        async () => {
          await refresh.click();
          return line.innerText();
        },
        { timeout: 100_000, intervals: [4_000] },
      )
      .not.toBe(first);
  });
});

// Email, background jobs, file storage and Google:
// - Each is a box (a section with that h2): "Email", "Background jobs", "File
//   storage", "Google accounts". Meters are named "Emails sent today", "Jobs
//   run today" and "Files stored". One column on phones in the order Database,
//   Email, Background jobs, File storage, Google accounts, Backups; two
//   columns on desktop, alternating, Database on the left.
// - Jobs are today's (UTC) row in job_calls. Other specs add a few small
//   stored files, so sizes here are large enough that theirs don't change the words.

const box = (page: Page, title: string) =>
  page.locator("section").filter({
    has: page.getByRole("heading", { level: 2, name: title, exact: true }),
  });

const BOXES = [
  "Database",
  "Email",
  "Background jobs",
  "File storage",
  "Google accounts",
  "Backups",
];

test("Confirm the system admin sees the email, background jobs, file storage and Google accounts boxes", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(60_000);
  await setJobCalls(40);
  await setBackups([30]);
  await asSystemAdmin(page, async () => {
    const email = box(page, "Email");
    await expect(
      email.getByText("Gmail, through the sending account"),
    ).toBeVisible();
    await expect(meter(page, /Emails sent today/)).toHaveAttribute(
      "aria-valuetext",
      /Emails sent today, [\d,]+ of 2,000 used, within limit/,
    );
    await expect(email.getByText("Counted since midnight")).toBeVisible();

    const jobs = box(page, "Background jobs");
    await expect(jobs.getByText("Upstash QStash free plan")).toBeVisible();
    await expect(meter(page, /Jobs run today/)).toHaveAttribute(
      "aria-valuetext",
      /Jobs run today, 40 of 1,000 used, within limit/,
    );
    await expect(jobs.getByText(/Resets at \d{1,2}:00 [AP]M/)).toBeVisible();

    const storage = box(page, "File storage");
    await expect(storage.getByText("Cloudflare R2 free plan")).toBeVisible();
    await expect(meter(page, /Files stored/)).toHaveAttribute(
      "aria-valuetext",
      /Files stored, .* of 10 GB used, within limit/,
    );
    await expect(storage.getByText("No monthly reset")).toBeVisible();

    const google = box(page, "Google accounts");
    await expect(google.getByText("Sending account")).toBeVisible();
    await expect(google.getByText("Calendar account")).toBeVisible();
    await expect(google.getByText("Files account")).toBeVisible();
    await expect(google.getByText("Connected", { exact: true })).toHaveCount(3);
    await expect(google.getByText("Waiting to go out")).toBeVisible();
    await expect(google.getByText("Nothing waiting")).toBeVisible();
    // Working accounts have nothing to run, and the box leads nowhere.
    await expect(google.getByText(/pnpm google-account/)).toHaveCount(0);
    await expect(google.getByRole("link")).toHaveCount(0);
    await expectNothingElseNeedsALook(page);

    const at = [];
    for (const title of BOXES) at.push((await box(page, title).boundingBox())!);
    if (testInfo.project.name === "phone") {
      const tops = at.map((b) => b.y);
      expect(tops).toEqual([...tops].sort((a, b) => a - b));
    } else {
      const [left, right] = [at[0]!.x, at[1]!.x];
      expect(right).toBeGreaterThan(left);
      expect(at.map((b) => b.x)).toEqual([
        left,
        right,
        left,
        right,
        left,
        right,
      ]);
    }
    await checkAccessibility(page);
    await shot(page, testInfo, "service-boxes");
  });
});

// A used-up meter fills its whole bar in the danger color (#D1242F, light).
const DANGER = "rgb(209, 36, 47)";

async function expectFullRedBar(page: Page, name: RegExp) {
  const bar = await meter(page, name).evaluate((track) => {
    const fill = track.firstElementChild!;
    return {
      filled:
        fill.getBoundingClientRect().width /
        track.getBoundingClientRect().width,
      color: getComputedStyle(fill).backgroundColor,
    };
  });
  expect(bar.filled).toBeCloseTo(1, 2);
  expect(bar.color).toBe(DANGER);
}

async function expectDangerNote(note: Locator) {
  await expect(note).toBeVisible();
  await expect(note).toHaveCSS("color", DANGER);
  await expect(note).toHaveCSS("font-weight", "600");
}

// Only the danger summary is an alert.
const dangerLink = (page: Page, name: string | RegExp) =>
  page.getByRole("alert").getByRole("link", { name });

test("Confirm 2,000 emails by HQ's own count, with Gmail still taking them, read Near the limit, and nothing says HQ holds any", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([30]);
  await addSentEmails(2000);
  await signInMember(context, { admin: true, grant: true });
  await page.goto("/system");

  const email = box(page, "Email");
  await expect(
    email.getByText("Near the limit", { exact: true }),
  ).toBeVisible();
  await expect(meter(page, /Emails sent today/)).toHaveAttribute(
    "aria-valuetext",
    "Emails sent today, 2,000 of 2,000 used, near the limit",
  );
  await expect(
    email.getByText("Gmail can stop at any time", { exact: true }),
  ).toBeVisible();
  await expect(email.getByText(/holding|Back at|Runs out/)).toHaveCount(0);
  await expect(dangerLink(page, /^Emails /)).toHaveCount(0);
  await checkAccessibility(page);
  await shot(page, testInfo, "email-near-limit");
});

test("Confirm background jobs at the daily limit show Limit reached with when they're back, and the summary says used up until then", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([30]);
  await setJobCalls(40);
  await signInMember(context, { admin: true, grant: true });
  await page.goto("/system");

  const jobs = box(page, "Background jobs");
  // The day resets at the same time whether or not it's used up.
  const resets = await jobs.getByText(/^Resets at /).innerText();
  const time = resets.replace("Resets at ", "");

  await setJobCalls(1000);
  await page.goto("/system");
  await expect(jobs.getByText("Limit reached", { exact: true })).toBeVisible();
  await expect(meter(page, /Jobs run today/)).toHaveAttribute(
    "aria-valuetext",
    "Jobs run today, 1,000 of 1,000 used, limit reached",
  );
  await expectFullRedBar(page, /Jobs run today/);
  await expectDangerNote(jobs.getByText(`Back at ${time}`, { exact: true }));
  await expect(jobs.getByText(/Runs out/)).toHaveCount(0);
  await expect(
    dangerLink(page, `Background jobs used up until ${time}`),
  ).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "jobs-limit-reached");
});

test("Confirm database hours and data transfer at their limits show Limit reached and the day they're back, with no run-out line", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([30]);
  await setNeon(withinLimit);
  await signInMember(context, { admin: true, grant: true });
  await page.goto("/system");

  const database = box(page, "Database");
  const resets = await database
    .getByText(/^Resets /)
    .first()
    .innerText();
  const back = resets.replace("Resets ", "Back ");

  await setNeon({ hours: 100, transferBytes: 6_000_000_000 });
  await page.goto("/system");
  await expect(
    database.getByText("Limit reached", { exact: true }),
  ).toHaveCount(2);
  await expect(meter(page, /Compute hours/)).toHaveAttribute(
    "aria-valuetext",
    "Compute hours, 100 of 100 used, limit reached",
  );
  await expect(meter(page, /Data transfer/)).toHaveAttribute(
    "aria-valuetext",
    /^Data transfer, .* of 5 GB used, limit reached$/,
  );
  await expectFullRedBar(page, /Compute hours/);
  await expectFullRedBar(page, /Data transfer/);
  await expect(database.getByText(back, { exact: true })).toHaveCount(2);
  await expectDangerNote(database.getByText(back, { exact: true }).first());
  await expect(database.getByText(/Runs out/)).toHaveCount(0);
  await expect(dangerLink(page, /^Compute hours /)).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "database-limit-reached");
});

test("Confirm file storage past 10 GB shows Over the free limit with the percentage used and what more costs", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([30]);
  await addStoredFiles(5, 2_080_000_000);
  await signInMember(context, { admin: true, grant: true });
  await page.goto("/system");

  const storage = box(page, "File storage");
  await expect(
    storage.getByText("Over the free limit", { exact: true }),
  ).toBeVisible();
  await expect(storage.getByText("104% used", { exact: true })).toBeVisible();
  await expect(
    storage.getByText("Past 10 GB, R2 charges about $0.015 per GB a month."),
  ).toBeVisible();
  // It has no reset, so it never reads as used up.
  await expect(storage.getByText("Limit reached")).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "File storage is over the free limit" }),
  ).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "storage-over-limit");
});

test("Confirm file storage over 80% shows Near the limit with the percentage used and what more costs", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([30]);
  await addStoredFiles(5, 1_720_000_000);
  await signInMember(context, { admin: true, grant: true });
  await page.goto("/system");

  const storage = box(page, "File storage");
  await expect(
    storage.getByText("Near the limit", { exact: true }),
  ).toBeVisible();
  await expect(storage.getByText("8.6 of 10 GB")).toBeVisible();
  await expect(storage.getByText("86% used")).toBeVisible();
  await expect(
    storage.getByText("Past 10 GB, R2 charges about $0.015 per GB a month."),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "File storage is 86% used" }),
  ).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "storage-near-limit");
});
