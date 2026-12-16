import type { Page } from "@playwright/test";
import { checkAccessibility, expect } from "../support/test";
import {
  BROKEN_TEXT,
  queueWaiting,
  seedConnection,
} from "./google-connection-helpers";
import {
  addSentEmails,
  addStoredFiles,
  asSystemAdmin,
  neonReads,
  setBackups,
  setNeon,
  setQStash,
  signInMember,
  test,
} from "./system-page-helpers";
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
//   hours, 71.3 of 100 used, within limit" or "..., runs out early"; the data
//   transfer meter is named "Data transfer" and measured against 5 GB.
// - The header's line reads "Read when you opened this page, <time>." with a
//   "Read again" link; Neon is read when the page opens and on "Read again",
//   never on a timer.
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
//   "Overdue".
// - "PostHog" and "Vercel" are link rows that open in a new tab.

const withinLimit = {
  hours: 71.3,
  periodDaysAgo: 25,
  transferBytes: 1_000_000_000,
};
const runsOutEarly = { hours: 90, periodDaysAgo: 10 };

const meter = (page: Page, name: RegExp) => page.getByRole("meter", { name });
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
      page.getByText(/Read when you opened this page, /),
    ).toBeVisible();
    await expect(control(page, "Read again")).toBeVisible();
    await expect(
      page.getByText("Everything is within its limit."),
    ).toBeVisible();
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

test("Confirm a month on pace to run out shows Runs out early with the date, the paid plan's cost, and a link to it in what needs a look", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setNeon(runsOutEarly);
  await setBackups([30]);
  await signInMember(context, { admin: true, grant: true });
  await page.goto("/system");

  await expect(meter(page, /Compute hours/)).toHaveAttribute(
    "aria-valuetext",
    /Compute hours, 90 of 100 used, runs out early/,
  );
  await expect(page.getByText("Runs out early", { exact: true })).toBeVisible();
  await expect(
    page.getByText(/Runs out \w{3} \d{1,2} at this pace/),
  ).toBeVisible();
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

test("Confirm a backup over 48 hours old shows Overdue with its hours, and no backup at all shows No backup yet and Overdue", async ({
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
  await expect(page.getByText("Overdue", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 1, name: "System" }),
  ).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "no-backup-yet");
});

test("Confirm Neon is read when the page opens and on Read again, and never while the page sits open", async ({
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
  await page.goto("/system");
  await expect(meter(page, /Compute hours/)).toHaveAttribute(
    "aria-valuetext",
    /71\.3 of 100 used/,
  );
  expect(await neonReads()).toBeGreaterThanOrEqual(before + 1);

  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  await page.waitForTimeout(3_000);
  expect(requests, "the open page makes no requests on its own").toEqual([]);

  const beforeAgain = await neonReads();
  await setNeon({ hours: 72.1 });
  await click(control(page, "Read again"));
  await expect(meter(page, /Compute hours/)).toHaveAttribute(
    "aria-valuetext",
    /72\.1 of 100 used/,
  );
  expect(await neonReads()).toBeGreaterThanOrEqual(beforeAgain + 1);
});

// Email, background jobs, file storage and Google:
// - Each is a box (a section with that h2): "Email", "Background jobs", "File
//   storage", "Google connection". Meters are named "Emails sent today", "Jobs
//   run today" and "Files stored". One column on phones in the order Database,
//   Email, Background jobs, File storage, Google connection, Backups; two
//   columns on desktop, alternating, Database on the left.
// - QStash is faked (fake-qstash-logs-server.ts). Other specs add a few small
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
  "Google connection",
  "Backups",
];

test("Confirm the system admin sees the email, background jobs, file storage and Google connection boxes", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(60_000);
  await setQStash({ events: 40 });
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
    await expect(jobs.getByText(/Resets \d{1,2}:00 [AP]M/)).toBeVisible();

    const storage = box(page, "File storage");
    await expect(storage.getByText("Cloudflare R2 free plan")).toBeVisible();
    await expect(meter(page, /Files stored/)).toHaveAttribute(
      "aria-valuetext",
      /Files stored, .* of 10 GB used, within limit/,
    );
    await expect(storage.getByText("No monthly reset")).toBeVisible();

    const google = box(page, "Google connection");
    await expect(google.getByText("Sending account")).toBeVisible();
    await expect(google.getByText("Calendar account")).toBeVisible();
    await expect(
      google.getByText("Not connected", { exact: true }),
    ).toHaveCount(2);
    await expect(google.getByText("Waiting to go out")).toBeVisible();
    await expect(google.getByText("Nothing waiting")).toBeVisible();
    await expect(
      google.getByText("An admin reconnects it in Chapter settings."),
    ).toBeVisible();
    await expect(
      google.getByRole("link", { name: "Google connection" }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Everything is within its limit."),
    ).toBeVisible();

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

test("Confirm emails and background jobs at their limits show Runs out early and are listed in what needs a look", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([30]);
  await addSentEmails(2000);
  await setQStash({ events: 1000 });
  await signInMember(context, { admin: true, grant: true });
  await page.goto("/system");

  for (const [title, name, used] of [
    ["Email", "Emails sent today", "2,000 of 2,000"],
    ["Background jobs", "Jobs run today", "1,000 of 1,000"],
  ] as const) {
    await expect(meter(page, new RegExp(name))).toHaveAttribute(
      "aria-valuetext",
      `${name}, ${used} used, runs out early`,
    );
    await expect(
      box(page, title).getByText("Runs out early", { exact: true }),
    ).toBeVisible();
    await expect(
      box(page, title).getByText(/Runs out around \d{1,2} [AP]M at this pace/),
    ).toBeVisible();
  }
  await expect(page.getByText("2 things need a look")).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Emails run out around \d{1,2} [AP]M/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /jobs run out around \d{1,2} [AP]M/i }),
  ).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "email-and-jobs-run-out");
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

test("Confirm disconnected Google accounts show when access ended and what's waiting, with a link for an admin to reconnect", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([30]);
  await seedConnection("sending", true);
  await seedConnection("calendar", true);
  await queueWaiting("sending", 3);
  await queueWaiting("calendar", 2);
  await signInMember(context, { admin: true, grant: true });
  await page.goto("/system");

  const google = box(page, "Google connection");
  await expect(google.getByText("Disconnected", { exact: true })).toHaveCount(
    2,
  );
  await expect(google.getByText(BROKEN_TEXT).first()).toBeVisible();
  await expect(
    google.getByText(
      /3 emails, 2 calendar changes · oldest from \w{3} \d{1,2}, \d{1,2}:\d\d [AP]M/,
    ),
  ).toBeVisible();
  await expect(
    google.getByRole("link", { name: "Google connection" }),
  ).toHaveAttribute("href", "/settings/chapter/google");
  for (const name of [
    "Sending account disconnected",
    "Calendar account disconnected",
  ])
    await expect(page.getByRole("link", { name })).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "google-disconnected");
});

test("Confirm when QStash doesn't answer, background jobs says Couldn't read and the other boxes still show", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([30]);
  await setQStash({ mode: "500" });
  await signInMember(context, { admin: true, grant: true });
  await page.goto("/system");

  const jobs = box(page, "Background jobs");
  await expect(jobs.getByText("Couldn't read")).toBeVisible();
  await expect(
    jobs.getByText("QStash didn't answer. The rest of this page still works."),
  ).toBeVisible();
  await expect(meter(page, /Jobs run today/)).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Couldn.t read/ })).toBeVisible();
  for (const name of [/Compute hours/, /Emails sent today/, /Files stored/])
    await expect(meter(page, name)).toBeVisible();
  await shot(page, testInfo, "qstash-down");

  await setQStash({ mode: "ok" });
  await click(control(jobs, "Try again"));
  await expect(meter(page, /Jobs run today/)).toHaveAttribute(
    "aria-valuetext",
    /40 of 1,000 used/,
  );
});
