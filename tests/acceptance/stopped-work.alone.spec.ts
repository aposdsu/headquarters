import type { BrowserContext, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { RESET_REQUIRED_EMAIL_KEY } from "../../lib/sign-in.ts";
import { setAccess } from "../support/google-accounts";
import { signIn } from "../support/auth";
import { TZ, daysAhead } from "./announcements-helpers";
import {
  ADDRESS,
  BROKEN_AT,
  FAKE,
  expect,
  queueWaiting,
  seedConnection,
} from "./google-connection-helpers";
import { makeMember, tag } from "./roster-helpers";
import { connectSending } from "./sending-account-helpers";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";
import {
  makeSystemAdmin,
  removeSystemAdminRow,
  signInAsSystemAdmin,
  signInSystemAdmin,
  test,
} from "./system-page-helpers";

// What admins, and someone waiting for a password link, read while an outside
// service refuses HQ or a limit holds its work. What notes and clears each
// reason is in tests/integration/stopped-work.test.ts, so these plant the rows:
//   rate_limit "stopped:<service>:<reason>"  last_request: the first refusal
//   rate_limit "gmail-limit:<kind>"          last_request: when HQ asks again
// Every admin page and the password pages read them, so this file runs with
// nothing else beside it and takes its rows away.

needsDatabase();

// Its rows go, and so does the mark on work held by them, which would be
// counted as waiting by the next test.
async function release() {
  const { $client } = getDb();
  await $client.query(
    `delete from rate_limit
     where key like 'stopped:%' or key like 'gmail-limit:%'
        or key like 'asked-while-stopped|%' or key like 'try-now|%'`,
  );
  await $client.query(
    `update outbox set last_error = null
     where done_at is null
       and (last_error like 'Google doesn''t let the app use its %'
         or last_error like 'Gmail''s limit is reached;%')`,
  );
}
test.beforeEach(release);
test.afterEach(release);

// HQ keeps the row that says when to ask next after a stop is over, so a second
// stop in one test replaces it, as HQ's own would.
async function plant(key: string, at: Date) {
  await getDb().$client.query(
    `insert into rate_limit (id, key, count, last_request)
     values (gen_random_uuid()::text, $1, 1, $2)
     on conflict (key) do update
       set count = excluded.count, last_request = excluded.last_request`,
    [key, at.getTime()],
  );
}

/**
 * The service as refused since `at`, and not to be asked for another hour, so
 * no work tries it and takes the stop away during the test. A password link or
 * sign-in code is tried whatever that time says.
 */
async function stopped(service: string, reason: string, at = BROKEN_AT) {
  await plant(`stopped:${service}:${reason}`, at);
  await plant(
    `asked-while-stopped|${service}`,
    new Date(Date.now() + 60 * 60 * 1000),
  );
}

const main = (page: Page) => page.getByRole("main");
/** The account's row on the System page. */
const row = (page: Page, account: "sending" | "calendar") =>
  page.locator(`#google-${account}`);
const box = (page: Page, title: string) =>
  page.locator("section").filter({
    has: page.getByRole("heading", { level: 2, name: title, exact: true }),
  });
const tryNow = (within: ReturnType<typeof row>) =>
  within.getByRole("button", { name: "Try now" });
const said = (page: Page, text: string) =>
  page.getByText(text, { exact: true }).first();

async function switchTo(context: BrowserContext, email: string) {
  await context.clearCookies();
  await signIn(context, email);
}

/** Opens a page and waits until it has read whether HQ can send email. */
async function openForgot(page: Page) {
  const read = page.waitForResponse((r) =>
    r.url().includes("/api/email-state"),
  );
  await page.goto("/forgot-password");
  await read;
}

async function askForLink(page: Page, email: string) {
  await page.getByLabel("Email").fill(email);
  await click(page.getByRole("button", { name: "Email me a link" }));
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
}

/**
 * Asks for a link while email is stopped, and reads the screen after it, which
 * is never "Check your email" first.
 */
async function askWhileStopped(page: Page, email: string) {
  await openForgot(page);
  await expect(page.getByText(CANT_SEND, { exact: true })).toBeVisible();
  await expect(page.getByText(NO_LINK_YET, { exact: true })).toBeVisible();
  const ask = page.getByRole("button", { name: "Email me a link" });
  await expect(ask).toBeEnabled();
  await page.getByLabel("Email").fill(email);
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (document.body.innerText.includes("Check your email"))
        document.body.dataset.promised = "yes";
    }).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  await click(ask);
  await expect(
    page.getByRole("heading", {
      name: "The app can't send email right now",
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText(MAY_STILL_COME)).toBeVisible();
  // The heading says it, so there's no flash.
  await expect(page.getByText(CANT_SEND, { exact: true })).toHaveCount(0);
  await expect(page.getByText(/You can send it again in \d+s/)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Back to sign in" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.body.dataset.promised ?? null),
  ).toBeNull();
}

/** The page after an officer's reset, asking for the link again. */
async function askAgainWhileStopped(page: Page) {
  await page.evaluate(
    ([key, email]) => sessionStorage.setItem(key!, email!),
    [RESET_REQUIRED_EMAIL_KEY, `nobody-${tag()}@example.test`],
  );
  await page.goto("/reset-required");
  await expect(page.getByText(CANT_SEND, { exact: true })).toBeVisible();
  await expect(page.getByText(NO_LINK_YET, { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      /^An officer reset your password, so you need a link to set a new one\. It goes to \S+@example\.test\.$/,
    ),
  ).toBeVisible();
  await click(page.getByRole("button", { name: "Send the link again" }));
  await expect(page.getByText("We'll try to send it.")).toBeVisible();
  await expect(page.getByText("Link sent.")).toHaveCount(0);
}

const STOPPED_LINE =
  "Google Workspace has Gmail turned off for this account. The app has been refused since Mar 14 at 9:20 AM.";
const STOPPED_HELP =
  "Whoever manages the chapter's Google Workspace can turn it on.";
const CANT_SEND = "The app can't send email right now.";
const NO_LINK_YET =
  "Until it's working again, a link may not come. Try again later, or ask an officer for help.";
const MAY_STILL_COME =
  /^If \S+ has an APO App account, a link may still come\. It works for 1 hour from when you asked\. If it doesn't come, try again later, or ask an officer for help\.$/;
const LIMITED =
  "The app's email is limited right now. If the link isn't there in a few minutes, try again later.";

test("Confirm the system admin reads that the sending account stopped, since when, what's waiting and what to do, on the System page, an admin reads the warning, and another member sees nothing of it", async ({
  page,
  context,
}, testInfo) => {
  await seedConnection("sending", false);
  await seedConnection("calendar", false);
  await queueWaiting("sending", 2);
  await stopped("sending", "gmail-off");
  await signInAsSystemAdmin(context);

  await page.goto("/system");
  const sending = row(page, "sending");
  await expect(
    page.getByRole("link", { name: "Sending account not working" }),
  ).toBeVisible();
  await expect(sending.getByText("Not working", { exact: true })).toBeVisible();
  await expect(sending).toContainText(STOPPED_LINE);
  await expect(sending).toContainText("2 emails are waiting to go out.");
  await expect(sending).toContainText(STOPPED_HELP);
  await expect(sending).not.toContainText("Connected");
  await expect(sending).not.toContainText("Reconnect");
  await expect(tryNow(sending)).toBeVisible();
  await expect(page.locator("#google-waiting")).toContainText("2 emails");
  await shot(page, testInfo, "stopped-system");

  await switchTo(context, SEEDED.admin);
  await page.goto("/settings");
  await expect(said(page, "The app can't send email.")).toBeVisible();
  await expect(
    page.getByText(
      "Google Workspace has Gmail turned off for the sending account. 2 emails are waiting. Ask whoever manages the chapter's Google Workspace to turn it on.",
    ),
  ).toBeVisible();

  await switchTo(context, SEEDED.exec);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.getByText("The app can't send email.")).toHaveCount(0);
  await expect(page.getByText(/Gmail turned off/)).toHaveCount(0);
});

test("Confirm a sending account without the permission to send shows Needs a permission as a danger and what's waiting, in the warning and on the System page", async ({
  page,
  context,
}, testInfo) => {
  await seedConnection("sending", false);
  await seedConnection("calendar", false);
  // Google has refused it the permission to send.
  await setAccess(getDb(), "sending", { refusedAt: BROKEN_AT });
  await stopped("sending", "permission");
  await queueWaiting("sending", 2);
  await signIn(context, SEEDED.admin);

  await page.goto("/settings");
  await expect(said(page, "The app can't send email.")).toBeVisible();
  await expect(
    page.getByText(
      "It doesn't have permission to send from the sending account. 2 emails are waiting. Ask the system admin to fix it. The System page tells them how.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Reconnect" })).toHaveCount(0);

  await signInAsSystemAdmin(context);
  await page.goto("/system");
  // A link in the summary's danger flash.
  await expect(
    page
      .getByRole("alert")
      .getByRole("link", { name: "Sending account needs a permission" }),
  ).toBeVisible();
  const onSystem = row(page, "sending");
  await expect(
    onSystem.getByText("Needs a permission", { exact: true }),
  ).toBeVisible();
  await expect(onSystem).toContainText(
    "The app doesn't have permission to send email from this account.",
  );
  await expect(onSystem).toContainText("2 emails are waiting to go out.");
  await expect(onSystem).not.toContainText("The system admin can fix it.");
  await expect(onSystem).not.toContainText("Connected");
  await shot(page, testInfo, "sending-without-permission");
});

test("Confirm while Gmail takes no more email admins read when HQ tries again, with no warning, and the new password page adds its line only after a link is asked for", async ({
  page,
  context,
}, testInfo) => {
  await seedConnection("sending", false);
  await seedConnection("calendar", false);
  await queueWaiting("sending", 2);
  // More than 12 hours off, so it's said with its day.
  const next = daysAhead(2);
  next.setUTCHours(15, 0, 0, 0);
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...options })
      .format(next)
      .replace(/\s/g, " ");
  const at = `${part({ weekday: "short", month: "short", day: "numeric" })} at ${part({ hour: "numeric", minute: "2-digit" })}`;
  await stopped("sending", "limit");
  await plant("gmail-limit:sending", next);
  const admin = await signInAsSystemAdmin(context);

  await page.goto("/system");
  const sending = row(page, "sending");
  await expect(sending.getByText("Paused", { exact: true })).toBeVisible();
  await expect(sending).toContainText(
    `Gmail's sending limit is reached. That can last several hours. The app tries again at ${at}, and sends the rest once one goes through.`,
  );
  await expect(sending).toContainText("2 emails are waiting to go out.");
  await expect(sending).not.toContainText("Connected");
  await expect(tryNow(sending)).toHaveCount(0);

  await expect(
    page.getByRole("link", { name: `Emails paused until ${at}` }),
  ).toBeVisible();
  // There's no Email box. The one Limits box holds the paused meter.
  await expect(box(page, "Email")).toHaveCount(0);
  const limits = box(page, "Limits");
  await expect(limits.getByText("Paused", { exact: true })).toBeVisible();
  await expect(limits).toContainText(`The app tries again at ${at}`);
  await expect(page.getByText("The app can't send email.")).toHaveCount(0);
  await shot(page, testInfo, "paused-system");

  await context.clearCookies();
  await openForgot(page);
  await expect(page.getByText(LIMITED)).toHaveCount(0);
  await expect(page.getByText(CANT_SEND)).toHaveCount(0);
  await askForLink(page, `nobody-${tag()}@example.test`);
  await expect(page.getByText(LIMITED)).toBeVisible();
  // And for an address that has an account.
  await openForgot(page);
  await askForLink(page, admin.email);
  await expect(page.getByText(LIMITED)).toBeVisible();
});

test("Confirm while email is stopped Forgot password and the page after an officer's reset say a link may not come, the same whether or not the address has an account", async ({
  page,
}, testInfo) => {
  // Disconnected, so the link asked for here makes no call to Google. One that
  // was tried and answered would end a planted stop.
  await seedConnection("sending", true);
  const member = await makeMember({ lastName: `Stop${tag()}`, signIn: true });

  const read: string[] = [];
  for (const email of [member.email, `nobody-${tag()}@example.test`]) {
    await askWhileStopped(page, email);
    // Only the masked address and the seconds left to wait may differ.
    read.push(
      (await main(page).innerText())
        .replace(/If \S+ has an/, "If the address has an")
        .replace(/\d+/g, "0"),
    );
  }
  expect(read[1]).toBe(read[0]);
  await shot(page, testInfo, "stopped-new-password");

  await askAgainWhileStopped(page);
  await shot(page, testInfo, "stopped-after-reset");
});

test("Confirm while Upstash refuses HQ's token an admin is warned that reminders may go out late and the system admin's System page says why, and the new password page says nothing", async ({
  page,
  context,
}) => {
  await stopped("jobs", "token-refused");
  await signIn(context, SEEDED.admin);

  await page.goto("/settings");
  await expect(said(page, "Reminders may go out late.")).toBeVisible();
  await expect(
    page.getByText(
      "Reminders and waiting lists wait until someone saves something in the app, or until 6:00 AM. Ask the system admin to fix it. The System page tells them how.",
    ),
  ).toBeVisible();

  await signInAsSystemAdmin(context);
  await page.goto("/system");
  await expect(
    page.getByRole("link", { name: "Background jobs not working" }),
  ).toBeVisible();
  const jobs = box(page, "Background jobs");
  await expect(jobs.getByText("Not working", { exact: true })).toBeVisible();
  await expect(jobs).toContainText(
    "Upstash has refused the app's token since Mar 14 at 9:20 AM.",
  );
  await expect(jobs).not.toContainText("only the system admin can fix it");

  await context.clearCookies();
  // Email is another service: with its account connected, nothing is said.
  await connectSending();
  await openForgot(page);
  await expect(page.getByText(CANT_SEND)).toHaveCount(0);
});

test("Confirm Try now works for the system admin, after which the calendar row is gone from the Google accounts box and the admin's warning goes, and another member's press does nothing", async ({
  page,
  context,
}, testInfo) => {
  const address = ADDRESS.calendar;
  await seedConnection("calendar", false);
  await seedConnection("sending", false);
  await queueWaiting("calendar", 2);
  await stopped("calendar", "not-allowed");
  const admin = await makeSystemAdmin();

  const reads = async () =>
    (
      await fetch(`${FAKE}/__fake/reads?address=${encodeURIComponent(address)}`)
    ).text();
  const stops = async () =>
    (
      await getDb().$client.query(
        "select 1 from rate_limit where key like 'stopped:calendar:%'",
      )
    ).rowCount;

  await switchTo(context, SEEDED.admin);
  await page.goto("/settings");
  await expect(said(page, "The app can't update calendars.")).toBeVisible();
  await expect(
    page.getByText(
      "Google Workspace doesn't let the app use the calendar account. 2 changes are waiting. Ask whoever manages the chapter's Google Workspace to allow it.",
    ),
  ).toBeVisible();

  await context.clearCookies();
  await signInSystemAdmin(context, admin.email);
  await page.goto("/system");
  const calendar = row(page, "calendar");
  await expect(tryNow(calendar)).toBeVisible();
  // The page stays open while someone without the permission takes over.
  await switchTo(context, SEEDED.exec);
  const before = await reads();
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST"),
    click(tryNow(calendar)),
  ]);
  expect(await reads()).toBe(before);
  expect(await stops()).toBe(1);

  await context.clearCookies();
  await signInSystemAdmin(context, admin.email);
  await page.goto("/system");
  await click(tryNow(calendar));
  await expect(
    said(
      page,
      "Working again. The app is making 2 waiting calendar changes now.",
    ),
  ).toBeVisible();
  // A working account has no row: the Google accounts box shows only what's
  // wrong, and never labels an account "Connected".
  await expect(calendar).toHaveCount(0);
  await shot(page, testInfo, "working-again");
  expect(await stops()).toBe(0);
  await switchTo(context, SEEDED.admin);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.getByText("The app can't update calendars.")).toHaveCount(
    0,
  );

  await stopped("calendar", "not-allowed");
  await context.clearCookies();
  await signInSystemAdmin(context, admin.email);
  await page.goto("/system");
  const again = page.locator("#google-calendar");
  await click(again.getByRole("button", { name: "Try now" }));
  await expect(again).toHaveCount(0);
  expect(await stops()).toBe(0);
  await removeSystemAdminRow(admin.id);
});
