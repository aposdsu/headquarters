import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { nextBackupAt } from "../../server/backups.ts";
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
  test,
} from "./system-page-helpers";
import { TZ } from "./announcements-helpers";
import { click, control, isPhone, openMenu, shot } from "./shell-helpers";

// The System page at /system, for the system admin alone: what's wrong first,
// then every limit in one box, closest first, beside the latest changes. Neon is
// faked (fake-neon-server.ts, reached through NEON_API_URL); its state and the
// backups table are shared, so the tests that change them hold a lock
// (system-page-helpers.ts).
//
// Assumptions the build must meet:
// - The page's h1 is "System". Under it, one line says "Checked at 9:41 AM." and
//   then "Last backup 6 hours ago." (Before the first backup it says "No backup
//   yet: the first one runs today at <time>." (or "tomorrow at <time>.", by the chapter's day) in place, where <time> is the backup
//   schedule (server/backups.ts, kept equal to the workflow) in the chapter's time zone,
//   so 3:17 AM in summer and 2:17 AM in winter, not a fixed 3:00 AM; in place of the second part;
//   while a backup is overdue it leaves that part out, since the problem
//   says it.) A "Refresh" button sits in the header (an icon button with the
//   same name on phones).
// - Meters have role="meter" with the words in aria-valuetext, for example
//   "Database hours, 71.3 of 100 used, within limit", "..., runs out early" or
//   "..., limit reached". The data transfer meter is named "Data transfer" and
//   measured against 5 GB.
// - "Limits" is one box (a section with that h2) with "Closest first" beside
//   its title and a meter for each limit. "Recent changes" is the box beside
//   it. There is no box for the database, email, jobs, storage or backups.
// - Problems come first, under the title. A problem is named by what's wrong,
//   as a link. With none, "No problems found".

const withinLimit = {
  hours: 71.3,
  periodDaysAgo: 25,
  transferBytes: 1_000_000_000,
};
const runsOutEarly = { hours: 90, periodDaysAgo: 10 };

const meter = (page: Page, name: RegExp) => page.getByRole("meter", { name });

const box = (page: Page, title: string) =>
  page.locator("section").filter({
    has: page.getByRole("heading", { level: 2, name: title, exact: true }),
  });

/** The "Checked at 9:41 AM. ..." line under the title. */
const checkLine = (page: Page) =>
  page.getByText(/^Checked at \d{1,2}:\d\d [AP]M\./);

/** The next scheduled backup's time of day in the chapter's zone, as "3:17 AM". */
const firstBackupTime = () =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    hour: "numeric",
    minute: "2-digit",
  })
    .format(nextBackupAt(new Date()))
    .replace(/\s/g, " ");

/** "today at 3:17 AM" or "tomorrow at 3:17 AM", by the chapter's own day. */
const firstBackupWhen = () => {
  const day = (at: Date) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(at);
  const next = nextBackupAt(new Date());
  return `${day(next) === day(new Date()) ? "today" : "tomorrow"} at ${firstBackupTime()}`;
};

const refreshButton = (page: Page) =>
  page.getByRole("button", { name: "Refresh", exact: true });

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

/**
 * Jobs that keep failing can be left behind by other specs and are a problem of
 * their own: all is well, or that's the one thing listed.
 */
async function expectNoOtherProblem(page: Page) {
  const well = page.getByText("No problems found", { exact: true });
  const failing = page.getByRole("link", {
    name: /^(1 job keeps|\d+ jobs keep) failing$/,
  });
  await expect(well.or(failing.first())).toBeVisible();
}

/** The meters' names in the order the Limits box lists them. */
async function limitOrder(page: Page) {
  return page
    .getByRole("meter")
    .evaluateAll((all) =>
      all.map((m) => (m.getAttribute("aria-valuetext") ?? "").split(",")[0]!),
    );
}

test("Confirm the system admin sees the check line with the time and the last backup, Refresh in the header, one Limits box with its meters, and no Backups box", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(60_000);
  await setNeon(withinLimit);
  await setBackups([6]);
  await asSystemAdmin(page, async () => {
    await expect(
      page.getByRole("heading", { level: 1, name: "System" }),
    ).toBeVisible();
    await expect(
      page.getByText(
        /^Checked at \d{1,2}:\d\d [AP]M\. Last backup 6 hours ago\.$/,
      ),
    ).toBeVisible();
    await expect(refreshButton(page)).toBeVisible();
    await expect(page.getByText(/Usage numbers as of/)).toHaveCount(0);
    await expect(control(page, "Refresh numbers")).toHaveCount(0);
    await expect(control(page, "Read again")).toHaveCount(0);

    const limits = box(page, "Limits");
    await expect(limits).toBeVisible();
    await expect(limits.getByText("Closest first")).toBeVisible();
    await expect(meter(page, /Database hours/)).toHaveAttribute(
      "aria-valuetext",
      /Database hours, 71\.3 of 100 used, within limit/,
    );
    await expect(meter(page, /Data transfer/)).toHaveAttribute(
      "aria-valuetext",
      /Data transfer, .* of 5 GB used, within limit/,
    );
    for (const name of [
      /Database hours/,
      /Data transfer/,
      /Emails sent today/,
      /Jobs run today/,
      /Files stored/,
    ])
      await expect(limits.getByRole("meter", { name })).toBeVisible();
    // One box for every limit: no box for each service.
    for (const title of [
      "Database",
      "Email",
      "Background jobs",
      "File storage",
      "Backups",
    ])
      await expect(
        page.getByRole("heading", { level: 2, name: title, exact: true }),
      ).toHaveCount(0);
    await expectNoOtherProblem(page);
    await checkAccessibility(page);
    await shot(page, testInfo, "system-admin-sees-limits");
  });
});

test("Confirm Problems come first, above the limits, and name what's wrong as a link with who it affects and what to do", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  await setNeon({ ...runsOutEarly });
  await setBackups([6]);
  const opened = Date.now();
  await asSystemAdmin(page, async () => {
    const day = await chapterDays(opened, 10 / 9);
    const problem = page.getByRole("link", {
      name: new RegExp(`^Database hours run out ${day}`),
    });
    await expect(problem).toBeVisible();
    await expect(
      page.getByText(
        /The app stops for everyone from then until \w{3} \d{1,2}, unless the database moves to the paid plan\./,
      ),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Open Neon" })).toHaveAttribute(
      "target",
      "_blank",
    );
    await expect(page.getByText("No problems found")).toHaveCount(0);
    const problemY = (await problem.boundingBox())!.y;
    const limitsY = (await box(page, "Limits").boundingBox())!.y;
    expect(problemY, "Problems sit above the Limits box").toBeLessThan(limitsY);
    await checkAccessibility(page);
    await shot(page, testInfo, "problems-first");
  });
});

test("Confirm a month on pace to run out shows the date and the paid plan's cost on its meter, and sorts before a limit that is only closer in percent", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  // Data on pace to pass 5 GB at 20% used, hours low, and storage at 80%.
  await setNeon({ hours: 10, periodDaysAgo: 5, transferBytes: 1_000_000_000 });
  await setBackups([6]);
  // stored_files.size is an integer column, so 8 GB is four rows of 2 GB.
  await addStoredFiles(4, 2_000_000_000);
  const opened = Date.now();
  await asSystemAdmin(page, async () => {
    await expect(meter(page, /Data transfer/)).toHaveAttribute(
      "aria-valuetext",
      /Data transfer, .* of 5 GB used, runs out early/,
    );
    // 1 GB in 5 days runs out 20 days from now at that pace.
    const dataDay = await chapterDays(opened, 20);
    await expect(
      page.getByText(new RegExp(`Runs out ${dataDay} at this pace`)),
    ).toBeVisible();
    await expect(
      page.getByText(
        /The paid plan would cost about \$\d+\.\d\d for the rest of [A-Z][a-z]+\./,
      ),
    ).toHaveCount(0);

    const order = await limitOrder(page);
    const at = (name: string) => order.indexOf(name);
    expect(at("Data transfer"), "on pace to run out comes first").toBe(0);
    expect(at("Files stored"), "then the closest by percent").toBeLessThan(
      at("Database hours"),
    );
    await shot(page, testInfo, "limits-closest-first");
  });
});

test("Confirm hours on pace to run out give their date in the notice only, not again under Limits, with the cost under the row, the danger fill and first place in the Limits box", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  await setNeon({ ...runsOutEarly, transferBytes: 4_000_000_000 });
  await setBackups([6]);
  const opened = Date.now();
  await asSystemAdmin(page, async () => {
    await expect(meter(page, /Database hours/)).toHaveAttribute(
      "aria-valuetext",
      /Database hours, 90 of 100 used, runs out early/,
    );
    await expect(meter(page, /Data transfer/)).toHaveAttribute(
      "aria-valuetext",
      /Data transfer, .* of 5 GB used, runs out early/,
    );
    // 90 of 100 hours in 10 days run out 10/9 days from now, and 4 of 5 GB run
    // out 2.5 days from now, so the two are never on the same day.
    const hoursDay = await chapterDays(opened, 10 / 9);
    const dataDay = await chapterDays(opened, 2.5);
    await expect(
      page.getByText(new RegExp(`Runs out ${dataDay} at this pace`)),
    ).toBeVisible();
    // The notice says when the hours run out, so their meter doesn't again.
    const hoursRow = meter(page, /Database hours/).locator("..");
    await expect(hoursRow).toContainText("90 of 100 hours");
    await expect(hoursRow).not.toContainText(/Runs out [A-Z][a-z]{2} \d/);
    await expect(
      page.getByText(new RegExp(`[Rr]uns? out ${hoursDay}`)),
    ).toHaveCount(1);
    await expect(
      page.getByText(
        /The paid plan would cost about \$\d+\.\d\d for the rest of [A-Z][a-z]+\./,
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("link", {
        name: new RegExp(`^Database hours run out ${hoursDay}`),
      }),
    ).toBeVisible();
    expect(
      (await limitOrder(page)).slice(0, 2).sort(),
      "the two that run out come first",
    ).toEqual(["Data transfer", "Database hours"]);
    await checkAccessibility(page);
    await shot(page, testInfo, "runs-out-early");
    // The bar takes the danger fill, checked in dark mode: in light mode it is the
    // same red as danger text, so only dark tells the two apart.
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(meter(page, /Database hours/).locator("> div")).toHaveCSS(
      "background-color",
      "rgb(248, 81, 73)",
    );
  });
});

test("Confirm when Neon doesn't answer, the meters say Couldn't read with Try again, the check line still shows the backup, and Try again reads it", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  await setNeon({ ...withinLimit, mode: "500" });
  await setBackups([6]);
  await asSystemAdmin(page, async () => {
    await expect(page.getByText("Couldn't read").first()).toBeVisible();
    await expect(
      page
        .getByText("Neon didn't answer. The rest of this page still works.")
        .first(),
    ).toBeVisible();
    await expect(meter(page, /Database hours/)).toHaveCount(0);
    await expect(page.getByText(/Last backup 6 hours ago\./)).toBeVisible();
    await expect(
      page.getByRole("meter", { name: /Emails sent today/ }),
    ).toBeVisible();
    await checkAccessibility(page);
    await shot(page, testInfo, "neon-down");

    await setNeon({ mode: "ok" });
    await click(control(page, "Try again").first());
    await expect(meter(page, /Database hours/)).toBeVisible();
  });
});

for (const mode of ["malformed", "hang"] as const) {
  test(`Confirm a Neon that ${mode === "hang" ? "never answers" : "answers nonsense"} still lets the page load with Couldn't read and the last backup`, async ({
    page,
    shared,
  }) => {
    void shared;
    test.setTimeout(30_000);
    await setNeon({ ...withinLimit, mode });
    await setBackups([6]);
    await asSystemAdmin(page, async () => {
      await expect(page.getByText("Couldn't read").first()).toBeVisible();
      await expect(page.getByText(/Last backup 6 hours ago\./)).toBeVisible();
    });
  });
}

test("Confirm a backup over 48 hours old is a problem the check line leaves out, and no backup yet says when the first one runs and is never overdue", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  await setNeon(withinLimit);
  await asSystemAdmin(page, async () => {
    await setBackups([52]);
    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: "System" }),
    ).toBeVisible();
    await expect(page.getByText("Backup overdue").first()).toBeVisible();
    await expect(
      page.getByText(/The last one finished 52 hours ago\./),
    ).toBeVisible();
    await expect(checkLine(page)).toBeVisible();
    await expect(checkLine(page)).not.toContainText("Last backup");
    await shot(page, testInfo, "backup-overdue");

    await setBackups([]);
    await page.reload();
    await expect(
      page.getByText("Checked at", { exact: false }).first(),
    ).toBeVisible();
    await expect(
      page.getByText(`No backup yet: the first one runs ${firstBackupWhen()}.`),
    ).toBeVisible();
    await expect(page.getByText(/runs tonight/)).toHaveCount(0);
    await expect(page.getByText("Backup overdue")).toHaveCount(0);
    await expect(page.getByText("Overdue", { exact: true })).toHaveCount(0);
    await checkAccessibility(page);
    await shot(page, testInfo, "no-backup-yet");
  });
});

test("Confirm the page reads the services when it opens and when Refresh is pressed, and never while it sits open", async ({
  page,
  shared,
}) => {
  void shared;
  test.setTimeout(60_000);
  await setNeon(withinLimit);
  await setBackups([6]);
  // Other specs open the page too, so the fake's counter can rise for reasons
  // of their own: it must rise by at least one here, and the "never in the
  // background" half is read from the browser's own network traffic.
  const before = await neonReads();
  // A clock the test can move, so a check on a timer fires without waiting.
  await page.clock.install();
  await asSystemAdmin(page, async () => {
    await expect(meter(page, /Database hours/)).toHaveAttribute(
      "aria-valuetext",
      /71\.3 of 100 used/,
    );
    expect(await neonReads()).toBeGreaterThanOrEqual(before + 1);
    const checked = await checkLine(page).innerText();

    const requests: string[] = [];
    page.on("request", (r) => requests.push(r.url()));
    // Requests are reported in the order they start, so once one of the test's
    // own shows up, any a timer started is already listed. The clock moves
    // twice: a timer that waits on something before asking is caught by the
    // second.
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
    await expect(checkLine(page)).toHaveText(checked);

    const beforeAgain = await neonReads();
    await setNeon({ hours: 72.1 });
    await click(refreshButton(page));
    await expect(meter(page, /Database hours/)).toHaveAttribute(
      "aria-valuetext",
      /72\.1 of 100 used/,
    );
    expect(await neonReads()).toBeGreaterThanOrEqual(beforeAgain + 1);
  });
});

test("Confirm Refresh says Checking now. and Refreshing… while it rechecks the whole page, then shows the new time and a screen reader hears it", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  // The time shows minutes, so the change can take up to a minute to show.
  test.setTimeout(180_000);
  await setNeon(withinLimit);
  await setBackups([6]);
  await asSystemAdmin(page, async () => {
    await expect(checkLine(page)).toBeVisible();
    const first = await checkLine(page).innerText();

    // A service that is slow to answer keeps the check going long enough to see.
    await setNeon({ ...withinLimit, mode: "hang" });
    await click(refreshButton(page));
    await expect(
      page.getByText("Checking now.", { exact: true }),
    ).toBeVisible();
    const busy = page.getByRole("button", { name: "Refreshing…" });
    await expect(busy).toBeVisible();
    await expect(busy).toBeDisabled();
    await shot(page, testInfo, "checking-now");

    await setNeon({ ...withinLimit, mode: "ok" });
    await expect(refreshButton(page)).toBeEnabled({ timeout: 45_000 });
    await expect(page.getByText("Checking now.")).toHaveCount(0);
    await expect(
      page
        .locator('[aria-live], [role="status"], [role="alert"]')
        .filter({ hasText: /Checked at \d{1,2}:\d\d [AP]M/ })
        .first(),
    ).toBeAttached();
    await expect
      .poll(
        async () => {
          await click(refreshButton(page));
          await expect(refreshButton(page)).toBeEnabled({ timeout: 45_000 });
          return checkLine(page).innerText();
        },
        { timeout: 120_000, intervals: [4_000] },
      )
      .not.toBe(first);
    await shot(page, testInfo, "checked-again");
  });
});

test("Confirm the Limits box sits beside Recent changes on a computer and above it elsewhere, which lists the newest five changes (three on a phone) and See all", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  await setNeon(withinLimit);
  await setBackups([6]);
  const t = randomUUID().slice(0, 8);
  const { $client } = getDb();
  const names = [1, 2, 3, 4, 5, 6].map((n) => `Recent ${t} number ${n}`);
  for (const [i, name] of names.entries())
    await $client.query(
      `insert into audit_log (at, actor_kind, actor_name, action, summary, record_type, record_id, record_name)
       values (now() + ($1 * interval '1 hour'), 'system-admin', 'Morgan Ellis', 'feature-switches.change', $2, 'feature-switch', 'roster', $3)`,
      [i + 1, `Changed ${name}`, name],
    );
  try {
    await asSystemAdmin(page, async () => {
      const limits = box(page, "Limits");
      const recent = box(page, "Recent changes");
      await expect(limits).toBeVisible();
      await expect(recent).toBeVisible();
      const a = (await limits.boundingBox())!;
      const b = (await recent.boundingBox())!;
      if (isPhone(page)) {
        expect(b.y, "Recent changes after Limits").toBeGreaterThan(
          a.y + a.height - 1,
        );
      } else {
        expect(b.x, "beside Limits, on its right").toBeGreaterThan(
          a.x + a.width,
        );
        expect(b.x - (a.x + a.width), "24px apart").toBeCloseTo(24, 0);
        expect(b.width, "two equal columns").toBeCloseTo(a.width, 0);
        expect(b.y, "level at the top").toBeCloseTo(a.y, 0);
      }
      const shown = isPhone(page) ? 3 : 5;
      for (const [i, name] of [...names].reverse().entries())
        await expect(recent.getByText(name).first(), name).toBeVisible({
          visible: i < shown,
        });
      await expect(
        recent.getByRole("link", { name: "See all", exact: true }),
      ).toBeVisible();
      await shot(page, testInfo, "limits-beside-recent-changes");
    });
  } finally {
    await $client.query("delete from audit_log where record_name like $1", [
      `Recent ${t} number %`,
    ]);
  }
});

// Email, background jobs, file storage and Google, all in the Limits box:
// - Meters are named "Emails sent today", "Jobs run today" and "Files stored".
// - Jobs are today's (UTC) row in job_calls. Other specs add a few small
//   stored files, so sizes here are large enough that theirs don't change the words.

test("Confirm the Limits box lists emails, jobs and files with what each counts and when it resets", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(60_000);
  await setJobCalls(40);
  await setBackups([6]);
  await asSystemAdmin(page, async () => {
    const limits = box(page, "Limits");
    await expect(meter(page, /Emails sent today/)).toHaveAttribute(
      "aria-valuetext",
      /Emails sent today, [\d,]+ of 2,000 used, within limit/,
    );
    await expect(limits.getByText("Counted since midnight")).toBeVisible();
    await expect(meter(page, /Jobs run today/)).toHaveAttribute(
      "aria-valuetext",
      /Jobs run today, 40 of 1,000 used, within limit/,
    );
    await expect(limits.getByText(/Resets at \d{1,2}:00 [AP]M/)).toBeVisible();
    await expect(meter(page, /Files stored/)).toHaveAttribute(
      "aria-valuetext",
      /Files stored, .* of 10 GB used, within limit/,
    );
    await expect(limits.getByText("No monthly reset")).toBeVisible();
    await expectNoOtherProblem(page);
    await checkAccessibility(page);
    await shot(page, testInfo, "limits-box");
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

test("Confirm 2,000 emails by the app's own count, with Gmail still taking them, say Gmail can stop at any time and make a problem of it, and nothing says the app holds any", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([6]);
  await addSentEmails(2000);
  await asSystemAdmin(page, async () => {
    const limits = box(page, "Limits");
    await expect(meter(page, /Emails sent today/)).toHaveAttribute(
      "aria-valuetext",
      /^Emails sent today, 2,000 of 2,000 used/,
    );
    await expect(
      limits.getByText("Gmail can stop at any time", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Emails are near Gmail's limit").first(),
    ).toBeVisible();
    await expect(limits.getByText(/holding|Back at|Runs out/)).toHaveCount(0);
    await checkAccessibility(page);
    await shot(page, testInfo, "email-near-limit");
  });
});

test("Confirm background jobs at the daily limit show Limit reached with when they're back", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([6]);
  await setJobCalls(40);
  await asSystemAdmin(page, async () => {
    const limits = box(page, "Limits");
    // The day resets at the same time whether or not it's used up.
    const resets = await limits.getByText(/^Resets at /).innerText();
    const time = resets.replace("Resets at ", "");

    await setJobCalls(1000);
    await page.reload();
    await expect(
      limits.getByText("Limit reached", { exact: true }).first(),
    ).toBeVisible();
    await expect(meter(page, /Jobs run today/)).toHaveAttribute(
      "aria-valuetext",
      "Jobs run today, 1,000 of 1,000 used, limit reached",
    );
    await expectFullRedBar(page, /Jobs run today/);
    await expectDangerNote(
      limits.getByText(`Back at ${time}`, { exact: true }),
    );
    await expect(limits.getByText(/Runs out/)).toHaveCount(0);
    await checkAccessibility(page);
    await shot(page, testInfo, "jobs-limit-reached");
  });
});

test("Confirm database hours and data transfer at their limits show Limit reached and the day they're back, with no run-out line", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([6]);
  await setNeon(withinLimit);
  await asSystemAdmin(page, async () => {
    const limits = box(page, "Limits");
    const resets = await limits
      .getByText(/^Resets /)
      .first()
      .innerText();
    // The database's two meters share their reset date.
    const back = resets.replace("Resets ", "Back ");

    await setNeon({ hours: 100, transferBytes: 6_000_000_000 });
    await page.reload();
    await expect(
      limits.getByText("Limit reached", { exact: true }),
    ).toHaveCount(2);
    await expect(meter(page, /Database hours/)).toHaveAttribute(
      "aria-valuetext",
      "Database hours, 100 of 100 used, limit reached",
    );
    await expect(meter(page, /Data transfer/)).toHaveAttribute(
      "aria-valuetext",
      /^Data transfer, .* of 5 GB used, limit reached$/,
    );
    await expectFullRedBar(page, /Database hours/);
    await expectFullRedBar(page, /Data transfer/);
    await expect(limits.getByText(back, { exact: true })).toHaveCount(2);
    await expectDangerNote(limits.getByText(back, { exact: true }).first());
    await expect(limits.getByText(/Runs out/)).toHaveCount(0);
    await checkAccessibility(page);
    await shot(page, testInfo, "database-limit-reached");
  });
});

test("Confirm file storage past 10 GB says how full it is and what more costs, and never reads Limit reached", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([6]);
  await addStoredFiles(5, 2_080_000_000);
  await asSystemAdmin(page, async () => {
    const limits = box(page, "Limits");
    await expect(limits.getByText("104% used", { exact: true })).toBeVisible();
    await expect(
      limits.getByText(
        "Past 10 GB, each extra GB costs about 2 cents a month.",
      ),
    ).toBeVisible();
    // It has no reset, so it never reads as used up.
    await expect(limits.getByText("Limit reached")).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "File storage is 104% used" }),
    ).toBeVisible();
    await checkAccessibility(page);
    await shot(page, testInfo, "storage-over-limit");
  });
});

test("Confirm file storage over 80% says how full it is and is a problem with what more costs", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([6]);
  await addStoredFiles(5, 1_720_000_000);
  await asSystemAdmin(page, async () => {
    const limits = box(page, "Limits");
    await expect(limits.getByText("8.6 of 10 GB")).toBeVisible();
    await expect(limits.getByText("86% used")).toBeVisible();
    await expect(
      limits.getByText(
        "Past 10 GB, each extra GB costs about 2 cents a month.",
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "File storage is 86% used" }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Nothing stops at the limit, but each GB past it costs about 2 cents a month. Delete files nobody needs.",
      ),
    ).toBeVisible();
    await checkAccessibility(page);
    await shot(page, testInfo, "storage-near-limit");
  });
});

/** Goes to a system page through the menu or tab bar, as a person does, so the app never reloads. */
async function goThroughMenu(page: Page, name: string) {
  const bar = page
    .getByRole("navigation", { name: /^(Main pages|Menu)$/ })
    .getByRole("link", { name, exact: true });
  if (await bar.count()) {
    await click(bar.first());
    return;
  }
  const menu = await openMenu(page);
  await click(menu.getByRole("link", { name, exact: true }).first());
}

test("Confirm the System page reads its services again when you come back to it from another system page", async ({
  page,
  shared,
}) => {
  void shared;
  test.setTimeout(90_000);
  await setNeon(withinLimit);
  await setBackups([6]);
  await asSystemAdmin(page, async () => {
    await expect(meter(page, /Database hours/)).toHaveAttribute(
      "aria-valuetext",
      /71\.3 of 100 used/,
    );
    await goThroughMenu(page, "Services");
    await expect(page).toHaveURL(/\/system\/services$/);
    await expect(page.getByText("71.3 of 100 hours").first()).toBeVisible();
    await expect(page.getByText("Checking now.")).toHaveCount(0);

    // Neon now says something else, and nothing is cached: coming back must ask.
    await setNeon({ hours: 80, periodDaysAgo: 10 });
    const before = await neonReads();
    await goThroughMenu(page, "System");
    await expect(page).toHaveURL(/\/system$/);
    await expect(meter(page, /Database hours/)).toHaveAttribute(
      "aria-valuetext",
      /80 of 100 used/,
    );
    expect(await neonReads()).toBeGreaterThan(before);
  });
});

test("Confirm a system page's title shows no focus ring when focus is moved to it in code", async ({
  page,
  shared,
}) => {
  void shared;
  test.setTimeout(60_000);
  await asSystemAdmin(page, async () => {
    for (const path of ["/system", "/system/admins", "/system/logs"]) {
      await page.goto(path);
      const title = page.getByRole("heading", { level: 1 });
      await expect(title).toBeVisible();
      // A key press first, so the browser treats focus as coming from the keyboard.
      await page.keyboard.press("Shift");
      const look = await title.evaluate((h) => {
        if (!h.hasAttribute("tabindex")) h.setAttribute("tabindex", "-1");
        (h as HTMLElement).focus();
        const style = getComputedStyle(h);
        return {
          focused: document.activeElement === h,
          style: style.outlineStyle,
          width: parseFloat(style.outlineWidth),
          shadow: style.boxShadow,
        };
      });
      expect(look.focused, `${path}: the title took focus`).toBe(true);
      expect(
        look.style === "none" || look.width === 0,
        `${path}: no outline on the focused title (${look.style} ${look.width}px)`,
      ).toBe(true);
      expect(look.shadow, `${path}: no ring drawn as a shadow`).toBe("none");
    }
  });
});
