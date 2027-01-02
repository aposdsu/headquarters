import { randomBytes } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { pushSubscriptions, systemAdmins } from "../../server/db/schema.ts";
import { isUsable } from "../../server/notifications/push-refusals.ts";
import { checkAccessibility, expect } from "../support/test";
import { setAccess } from "../support/google-accounts";
import {
  BROKEN_TEXT,
  queueWaiting,
  seedConnection,
} from "./google-connection-helpers";
import { newDevice } from "./push-notifications-helpers";
import { makeMember, tag } from "./roster-helpers";
import {
  ageKeptNeonAnswer,
  asSystemAdmin,
  changeFakeNeonOnly,
  makeSystemAdmin,
  neonReads,
  removeSystemAdminRow,
  setBackups,
  setNeon,
  signInAsSystemAdmin,
  test,
  withDefaultNameAndLogo,
  withoutAdmins,
} from "./system-page-helpers";
import { signIn } from "../support/auth";
import {
  makeSignInAdmin,
  signInAndSetUp,
} from "./system-admin-passwords-helpers";
import { SEEDED, click, shot } from "./shell-helpers";

// The System page while HQ's Google accounts are disconnected or lack a
// permission, or a device has push on with another key. The first two put a
// warning on every admin's pages and the last adds to what needs a look, so
// these run apart from all other specs. The rest of the page is in
// system-page.spec.ts.

const box = (page: Page, title: string) =>
  page.locator("section").filter({
    has: page.getByRole("heading", { level: 2, name: title, exact: true }),
  });

test("Confirm disconnected Google accounts show the system admin when access ended and what's waiting", async ({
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
  await signInAsSystemAdmin(context);
  await page.goto("/system");

  const google = box(page, "Google accounts");
  await expect(google.getByText("Disconnected", { exact: true })).toHaveCount(
    2,
  );
  await expect(google.getByText(BROKEN_TEXT).first()).toBeVisible();
  await expect(
    google.getByText(
      /3 emails, 2 calendar changes · oldest from \w{3} \d{1,2}, \d{1,2}:\d\d [AP]M/,
    ),
  ).toBeVisible();
  await expect(google.getByText("The system admin can fix it.")).toHaveCount(0);
  // The box holds the steps that fix it, so each disconnected account says them.
  for (const account of ["sending", "calendar"])
    await expect(
      google.getByText(new RegExp(`run pnpm google-account ${account}\\.`)),
    ).toBeVisible();
  await expect(google.getByRole("link")).toHaveCount(0);
  for (const name of [
    "Sending account disconnected",
    "Calendar account disconnected",
  ])
    await expect(page.getByRole("link", { name })).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "google-disconnected");
});

test("Confirm the System page says an account without a permission the app asks for needs one, and what needs a look lists it", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([30]);
  await setAccess(getDb(), "sending", { refusedAt: new Date() });
  // The permission refused was the one to send: without this, only reading the
  // mailbox is assumed to be refused, and email still goes out.
  const stop = "stopped:sending:permission";
  const { $client } = getDb();
  await $client.query(
    `insert into rate_limit (id, key, count, last_request)
     values (gen_random_uuid()::text, $1, 1, $2)
     on conflict (key) do update set last_request = excluded.last_request`,
    [stop, Date.now()],
  );
  try {
    await signInAsSystemAdmin(context);
    await page.goto("/system");

    await expect(
      box(page, "Google accounts").getByText("Needs a permission", {
        exact: true,
      }),
    ).toHaveCount(1);
    await expect(
      page.getByRole("link", { name: "Sending account needs a permission" }),
    ).toHaveAttribute("href", "#google-sending");
    await checkAccessibility(page);
    await shot(page, testInfo, "google-needs-a-permission");
  } finally {
    await $client.query("delete from rate_limit where key = $1", [stop]);
  }
});

test("Confirm a device that turned push on with another key is counted in what needs a look and in the Push notifications box", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await setBackups([30]);
  const owner = await makeMember({ lastName: `Device${tag()}` });
  const device = newDevice();
  const publicKey = Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString(
    "base64url",
  );
  // Other tests may have left devices with another key, which the page counts
  // too, so count those first. The app's key is read from what Notification
  // settings hands a member's browser: a system admin isn't a member, so their
  // request gets no page.
  await signIn(context, SEEDED.admin);
  const settings = await page.request.get("/settings/notifications", {
    headers: { RSC: "1" },
  });
  const appKey = /"publicKey":"([\w-]+)"/.exec(await settings.text())?.[1];
  expect(appKey).toBeTruthy();
  await context.clearCookies();
  await signInAsSystemAdmin(context);
  // A device not reached for 90 days isn't counted.
  const counted = Date.now() - 90 * 24 * 60 * 60 * 1000;
  const already = (await getDb().select().from(pushSubscriptions)).filter(
    (d) =>
      !isUsable(d, appKey!) &&
      (d.lastUsedAt ?? d.createdAt).getTime() > counted,
  ).length;
  const devices = `${(already + 1).toLocaleString("en-US")} ${already ? "devices" : "device"}`;
  await getDb()
    .insert(pushSubscriptions)
    .values({ memberId: owner.id, ...device, publicKey });
  try {
    await page.goto("/system");

    await expect(
      page.getByRole("link", {
        name: new RegExp(`Push is off on ${devices} since its key changed`),
      }),
    ).toBeVisible();
    const push = box(page, "Push notifications");
    await expect(push.getByText(devices, { exact: true })).toBeVisible();
    await expect(
      push.getByText(
        "They turned push on with another key, so push is off there.",
      ),
    ).toBeVisible();
    // "Not working" while no device at all uses the app's key, "Off" once one
    // does, and other tests may have left devices behind.
    await expect(push.getByText(/^(Off|Not working)$/)).toBeVisible();
    await checkAccessibility(page);
    await shot(page, testInfo, "push-on-another-key");
  } finally {
    await getDb()
      .delete(pushSubscriptions)
      .where(eq(pushSubscriptions.endpoint, device.endpoint));
  }
});

// The Get started box of a new copy: no admin yet, the app's name and logo not
// set, and no other system admin than the one looking. Whether turning features
// on is done depends on the feature switches, which the server reads once a
// minute, so these tests count steps by how much they change. The app these
// run against has every feature on, so the invite step opens Admins; with
// Invitations and Roles and grants off it opens Feature switches instead
// (system-get-started.alone.switches-off.spec.ts).
const STEPS = [
  {
    name: /Give the app its name and logo/,
    line: "Members see it in the menu, on the sign-in page and in emails.",
    opens: /\/system\/settings/,
  },
  {
    name: /Turn features on/,
    // Worded from what is on: "N of M are on." here, where every switch is.
    line: "",
    opens: /\/system\/feature-switches$/,
  },
  {
    name: /Invite the first admin/,
    line: "An admin sets up the chapter: its terms, members and permissions.",
    opens: /\/system\/admins$/,
  },
  {
    name: /Add a second system admin/,
    line: "So someone else can sign in if you can't.",
    opens: /\/system\/system-admins$/,
  },
];

const getStarted = (page: Page) => box(page, "Get started");

async function stepsDone(page: Page) {
  const aside = getStarted(page).getByText(/^\d of 4 done$/);
  await expect(aside).toBeVisible();
  return Number((await aside.innerText()).slice(0, 1));
}

async function onlySystemAdmin() {
  const rows = await getDb().select().from(systemAdmins);
  // Other tests' system admins are gone by now, since this runs alone.
  expect(rows.length, "only the test's own system admin exists").toBe(1);
}

test("Confirm a new copy's System page lists four Get started steps in order, each opening its page", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(90_000);
  await setBackups([30]);
  await withDefaultNameAndLogo(() =>
    withoutAdmins(() =>
      asSystemAdmin(page, async () => {
        await onlySystemAdmin();
        const started = getStarted(page);
        await expect(started).toBeVisible();
        const links = started.getByRole("link");
        await expect(links).toHaveCount(4);
        for (const [i, step] of STEPS.entries()) {
          await expect(links.nth(i)).toContainText(step.name);
          if (step.line) await expect(links.nth(i)).toContainText(step.line);
        }
        // Every switch is on in this copy, so the step never says all are off.
        await expect(links.nth(1)).toContainText(/\d+ of \d+ are on\./);
        await expect(links.nth(1)).not.toContainText(/All \d+ are off/);
        expect(
          await stepsDone(page),
          "nothing is done but maybe features",
        ).toBeLessThanOrEqual(1);
        await shot(page, testInfo, "get-started");

        for (const [i, step] of STEPS.entries()) {
          await click(getStarted(page).getByRole("link").nth(i));
          await expect(page).toHaveURL(step.opens);
          await page.goBack();
          await expect(getStarted(page)).toBeVisible();
        }
      }),
    ),
  );
});

test("Confirm each Get started step done raises the count by one, a done step still opens its page, and the box goes once all four are done", async ({
  page,
  shared,
}) => {
  void shared;
  test.setTimeout(90_000);
  await setBackups([30]);
  const member = await makeMember({ lastName: `Started${tag()}` });
  const second = await makeSystemAdmin();
  await getDb().delete(systemAdmins).where(eq(systemAdmins.id, second.id));
  try {
    await withDefaultNameAndLogo(() =>
      withoutAdmins(() =>
        asSystemAdmin(page, async () => {
          await onlySystemAdmin();
          const { $client } = getDb();
          const before = await stepsDone(page);
          expect(before).toBeLessThanOrEqual(1);

          await $client.query("insert into admins (member_id) values ($1)", [
            member.id,
          ]);
          await page.reload();
          expect(await stepsDone(page), "an admin exists").toBe(before + 1);

          await $client.query(
            "insert into chapter_settings (name, value) values ('name', $1)",
            [`Started ${tag()}`],
          );
          await page.reload();
          expect(await stepsDone(page), "the app has its own name").toBe(
            before + 2,
          );
          await expect(getStarted(page).getByRole("link")).toHaveCount(4);
          // A done step has the done icon and its name muted; a pending one has neither.
          const looks = await getStarted(page)
            .getByRole("link")
            .evaluateAll((all) =>
              all.map((a) => {
                const walk = document.createTreeWalker(a, NodeFilter.SHOW_TEXT);
                let name: Element | null = null;
                for (let n = walk.nextNode(); n && !name; n = walk.nextNode())
                  if (
                    /^(\d+\. )?(Give the app|Turn features|Invite the first|Add a second)/.test(
                      n.textContent ?? "",
                    )
                  )
                    name = n.parentElement;
                return {
                  done: !!a.querySelector('[aria-label="Done"]'),
                  color: getComputedStyle(name!).color,
                };
              }),
            );
          const done = looks.filter((l) => l.done);
          const pending = looks.filter((l) => !l.done);
          expect(done.length, "done steps show the done icon").toBe(before + 2);
          expect(pending.length).toBeGreaterThan(0);
          expect(new Set(done.map((l) => l.color)).size).toBe(1);
          expect(new Set(pending.map((l) => l.color)).size).toBe(1);
          expect(
            done[0]!.color,
            "a done step's name is muted, not styled like a pending one",
          ).not.toBe(pending[0]!.color);
          await click(getStarted(page).getByRole("link").nth(2));
          await expect(page).toHaveURL(/\/system\/admins$/);
          await page.goBack();

          await getDb().insert(systemAdmins).values({
            id: second.id,
            name: second.email,
            firstName: second.firstName,
            lastName: second.lastName,
            email: second.email,
            emailVerified: true,
            twoFactorEnabled: true,
          });
          await page.reload();
          if (before === 1) {
            await expect(getStarted(page)).toHaveCount(0);
          } else {
            expect(await stepsDone(page), "a second system admin").toBe(3);
          }
        }),
      ),
    );
  } finally {
    await removeSystemAdminRow(second.id);
  }
});

/** Runs `body` with the chapter's saved time zone as given (null: never saved), then puts it back. */
async function withSavedTimeZone(
  value: string | null,
  body: () => Promise<void>,
) {
  const { $client } = getDb();
  const kept = (
    await $client.query(
      "select value from chapter_settings where name = 'timeZone'",
    )
  ).rows as { value: string }[];
  const clear = () =>
    $client.query("delete from chapter_settings where name = 'timeZone'");
  try {
    await clear();
    if (value)
      await $client.query(
        "insert into chapter_settings (name, value) values ('timeZone', $1)",
        [value],
      );
    await body();
  } finally {
    await clear();
    for (const row of kept)
      await $client.query(
        "insert into chapter_settings (name, value) values ('timeZone', $1)",
        [row.value],
      );
  }
}

const savedTimeZone = async () =>
  (
    await getDb().$client.query(
      "select value from chapter_settings where name = 'timeZone'",
    )
  ).rows[0]?.value as string | undefined;

/** Finishes a new system admin's first sign-in from a browser set to Los Angeles time. */
async function finishSignInFromLosAngeles(
  browser: Browser,
  baseURL: string | undefined,
) {
  const admin = await makeSignInAdmin();
  const context = await browser.newContext({
    baseURL,
    timezoneId: "America/Los_Angeles",
  });
  try {
    const page = await context.newPage();
    await signInAndSetUp(page, admin);
    return { page, context, admin };
  } catch (e) {
    await context.close();
    await removeSystemAdminRow(admin.id);
    throw e;
  }
}

const TIME_ZONE_SUMMARY = "Set the chapter's time zone to the browser's";

const timeZoneAudit = async () =>
  (
    await getDb().$client.query(
      "select field, before, after from audit_log where summary = $1 order by at",
      [TIME_ZONE_SUMMARY],
    )
  ).rows as { field: string; before: string; after: string }[];

/** Runs `body` with setup marked finished or not as given, then puts the row back as it was. */
async function withSetupFinished(finished: boolean, body: () => Promise<void>) {
  const { $client } = getDb();
  const kept = (
    await $client.query(
      "select value from chapter_settings where name = 'setupFinishedAt'",
    )
  ).rows as { value: string }[];
  const clear = () =>
    $client.query(
      "delete from chapter_settings where name = 'setupFinishedAt'",
    );
  try {
    await clear();
    if (finished)
      await $client.query(
        "insert into chapter_settings (name, value) values ('setupFinishedAt', $1)",
        [new Date().toISOString()],
      );
    await body();
  } finally {
    await clear();
    for (const row of kept)
      await $client.query(
        "insert into chapter_settings (name, value) values ('setupFinishedAt', $1)",
        [row.value],
      );
  }
}

test("Confirm finishing sign-in from a Los Angeles browser on a copy with no saved time zone saves America/Los_Angeles, records it in Logs, and times show in Pacific time", async ({
  browser,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(120_000);
  const logged = (await timeZoneAudit()).length;
  await withDefaultNameAndLogo(() =>
    withoutAdmins(() =>
      withSavedTimeZone(null, () =>
        withSetupFinished(false, async () => {
          expect(await savedTimeZone()).toBeUndefined();
          const { page, context, admin } = await finishSignInFromLosAngeles(
            browser,
            testInfo.project.use.baseURL,
          );
          try {
            await expect.poll(savedTimeZone).toBe("America/Los_Angeles");
            await expect
              .poll(async () => (await timeZoneAudit()).slice(logged))
              .toEqual([
                {
                  field: "Time zone",
                  before: "UTC",
                  after: "America/Los_Angeles",
                },
              ]);
            await page.goto("/system/logs");
            await expect(page.getByText(/Pacific time\.$/)).toBeVisible();
            await shot(page, testInfo, "logs-time-zone");
          } finally {
            await context.close();
            await removeSystemAdminRow(admin.id);
          }
        }),
      ),
    ),
  );
});

test("Confirm after a first sign-in from a Los Angeles browser Get started ends with the saved time zone, with no link", async ({
  browser,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(120_000);
  await withDefaultNameAndLogo(() =>
    withoutAdmins(() =>
      withSavedTimeZone(null, () =>
        withSetupFinished(false, async () => {
          const { page, context, admin } = await finishSignInFromLosAngeles(
            browser,
            testInfo.project.use.baseURL,
          );
          try {
            await expect.poll(savedTimeZone).toBe("America/Los_Angeles");
            await page.goto("/system");
            const line = getStarted(page).getByText(/^Time zone:/);
            await expect(line).toHaveText(
              "Time zone: Pacific time, from your browser. An admin can change it in Settings \u203a Chapter \u203a General.",
            );
            await expect(line.getByRole("link")).toHaveCount(0);
            await shot(page, testInfo, "get-started-time-zone");
          } finally {
            await context.close();
            await removeSystemAdminRow(admin.id);
          }
        }),
      ),
    ),
  );
});

test("Confirm finishing sign-in from a Los Angeles browser never overwrites a time zone already saved", async ({
  browser,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(120_000);
  const logged = (await timeZoneAudit()).length;
  await withDefaultNameAndLogo(() =>
    withoutAdmins(() =>
      withSavedTimeZone("America/New_York", () =>
        withSetupFinished(false, async () => {
          const { page, context, admin } = await finishSignInFromLosAngeles(
            browser,
            testInfo.project.use.baseURL,
          );
          try {
            await page.goto("/system");
            await expect(getStarted(page)).toBeVisible();
            expect(await savedTimeZone()).toBe("America/New_York");
            expect(await timeZoneAudit()).toHaveLength(logged);
            await page.goto("/system/logs");
            await expect(page.getByText(/Eastern time\.$/)).toBeVisible();
          } finally {
            await context.close();
            await removeSystemAdminRow(admin.id);
          }
        }),
      ),
    ),
  );
});

test("Confirm finishing sign-in from a Los Angeles browser never sets the time zone of a chapter whose setup is finished", async ({
  browser,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(120_000);
  const logged = (await timeZoneAudit()).length;
  await withDefaultNameAndLogo(() =>
    withoutAdmins(() =>
      withSavedTimeZone(null, () =>
        withSetupFinished(true, async () => {
          const { context, admin } = await finishSignInFromLosAngeles(
            browser,
            testInfo.project.use.baseURL,
          );
          try {
            expect(await savedTimeZone()).toBeUndefined();
            expect(await timeZoneAudit()).toHaveLength(logged);
          } finally {
            await context.close();
            await removeSystemAdminRow(admin.id);
          }
        }),
      ),
    ),
  );
});

// Reading again (Services › Rules): the System page reads its services when it's
// opened and when someone comes back after more than a minute, shows the last
// numbers with "Checking now." until the new ones arrive, and reads nothing on
// a timer. A service read in the last 30 seconds isn't read again, so these run alone.

const databaseHours = (page: Page) =>
  page.getByRole("meter", { name: /Database hours/ });

async function neonBack() {
  await setNeon({ hours: 10, transferBytes: 0, periodDaysAgo: 10, mode: "ok" });
}

test("Confirm opening System reads its services again by itself and shows the last numbers with Checking now. until the new ones arrive", async ({
  page,
  shared,
}) => {
  void shared;
  test.setTimeout(180_000);
  try {
    await setNeon({ hours: 71.3, periodDaysAgo: 10 });
    await setBackups([6]);
    await asSystemAdmin(page, async () => {
      await expect(databaseHours(page)).toHaveAttribute(
        "aria-valuetext",
        /71\.3 of 100 used/,
      );
      await expect(page.getByText("Checking now.")).toHaveCount(0);

      // Neon now says something else and is slow: once 30 seconds have passed,
      // opening the page asks again and shows the last numbers meanwhile.
      await changeFakeNeonOnly({ mode: "hang", hours: 80 });
      await ageKeptNeonAnswer();
      const before = await neonReads();
      await expect(async () => {
        // The load event waits for the whole stream, so look while it streams.
        await page.goto("/system", { waitUntil: "commit" });
        await expect(page.getByText("Checking now.")).toBeVisible({
          timeout: 3_000,
        });
        // The last numbers are there at the same time, not after the read.
        await expect(databaseHours(page)).toHaveAttribute(
          "aria-valuetext",
          /71\.3 of 100 used/,
          { timeout: 1_000 },
        );
      }).toPass({ timeout: 60_000, intervals: [2_000] });
      expect(await neonReads()).toBeGreaterThan(before);

      await setNeon({ mode: "ok" });
      await page.goto("/system");
      await expect(page.getByText("Checking now.")).toHaveCount(0, {
        timeout: 30_000,
      });
      await expect(databaseHours(page)).toHaveAttribute(
        "aria-valuetext",
        /80 of 100 used/,
      );
    });
  } finally {
    await neonBack();
  }
});

test("Confirm coming back to System after more than a minute away reads its services again", async ({
  page,
  shared,
}) => {
  void shared;
  test.setTimeout(180_000);
  try {
    await setBackups([6]);
    await page.clock.install();
    await asSystemAdmin(page, async () => {
      await expect(page.getByText("Checking now.")).toHaveCount(0, {
        timeout: 30_000,
      });
      const before = await neonReads();
      await expect(async () => {
        await page.evaluate(() => {
          Object.defineProperty(document, "visibilityState", {
            value: "hidden",
            configurable: true,
          });
          document.dispatchEvent(new Event("visibilitychange"));
        });
        await page.clock.fastForward(61_000);
        await page.evaluate(() => {
          Object.defineProperty(document, "visibilityState", {
            value: "visible",
            configurable: true,
          });
          document.dispatchEvent(new Event("visibilitychange"));
        });
        expect(await neonReads()).toBeGreaterThan(before);
      }).toPass({ timeout: 90_000, intervals: [3_000] });
    });
  } finally {
    await neonBack();
  }
});
