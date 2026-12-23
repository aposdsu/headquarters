import { devices, type Page } from "@playwright/test";
import { and, eq, gt, gte, inArray, lte } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  chapterSettings,
  googleConnections,
  grants,
  rolePermissions,
  roles,
  terms,
} from "../../server/db/schema.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { signIn } from "../support/auth";
import { cutShort, enlarge, largeTextBrowser } from "./large-text-helpers";
import { makeMember, tag } from "./roster-helpers";
import { escapeRegExp } from "./shared-files-helpers";
import { SEEDED, click, shot } from "./shell-helpers";
import {
  ADDRESS,
  ADMIN_NAME,
  BROKEN_TEXT,
  INTERNAL_CLIENT_ID,
  SCREEN,
  BROKEN_AT,
  FAKE,
  OTHER_KEY,
  UNREADABLE,
  saveConnection,
  accountButton,
  authRequests,
  expect,
  queueNotCounted,
  queueWaiting,
  savedConnection,
  seedConnection,
  setAddresses,
  signInOnGoogle,
  test,
} from "./google-connection-helpers";
import { DRIVE_FILE_SCOPE } from "./fake-drive-uploads.ts";
import {
  breakFiles,
  connectFiles,
  setSetting,
  test as filesTest,
} from "./shared-files-upload-helpers";

// The Google connection screen and the admins' warning, screens.
// The server half of "a connection breaks, HQ notices" (an error reaches error
// tracking) is in google-connection.test.ts. Google is the fake in
// fake-google-server.ts (the app reaches it through GOOGLE_TEST_URL, and
// HQ's internal OAuth client is "e2e-internal-client").
//
// Assumed: the screen
// is the Chapter group at /settings/chapter/google; each account's button is a
// button or link named "Continue with Google" (never connected) or "Reconnect"
// (broken); the rows are the sending account's, the calendar account's, then the files
// account's. The files account has no address (so no button) unless a test sets one.
// "Connected <Mon d> by <name>" names the admin who signed in on Google's screen.
//
// Every test runs one at a time (google-connection-helpers.ts): HQ has one set of Google
// accounts. A broken account puts a warning on every admin's pages, so this file
// also runs apart from all other specs. Not tested here, by hand: Google's own
// "internal" check with the real accounts.

const SENDING_SCOPES = [
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
];
// The calendar account's permissions: it creates and shares the calendars HQ
// makes. It may also be asked to read events on calendars shared with it.
const CALENDAR_SCOPES = [
  "https://www.googleapis.com/auth/calendar.app.created",
  "https://www.googleapis.com/auth/calendar.acls",
];
// HQ also asks to know who signed in (it checks the account);
// these carry no data access.
const IDENTITY_SCOPES = ["openid", "email"];
const CALENDAR_MAY_ALSO =
  "https://www.googleapis.com/auth/calendar.events.readonly";

const FIELD = {
  sending: "Sending account",
  calendar: "Calendar account",
  files: "Files account",
};
const NOT_AN_ADDRESS = "Enter an email address, like name@example.com.";
const NEEDS_ADDRESS =
  "An address can't be removed, only changed. Type the new one.";

// The box of accounts has a row under each of the same names as the fields.
const box = (page: Page) =>
  page.getByRole("region", { name: "HQ's Google accounts" });
const field = (page: Page, account: keyof typeof FIELD) =>
  page.getByRole("textbox", { name: FIELD[account], exact: true });
const save = (page: Page) =>
  click(page.getByRole("button", { name: "Save changes" }));
const toast = (page: Page, text: string) =>
  page.getByText(text, { exact: true }).first();
const question = (page: Page, name: string) =>
  page
    .getByRole("dialog", { name })
    .or(page.getByRole("alertdialog", { name }));

/** Saves an address the way someone else's save would leave it. */
async function putAddress(name: string, value: string) {
  await getDb()
    .insert(chapterSettings)
    .values({ name, value })
    .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
}

async function savedAddresses() {
  const rows = await getDb()
    .select()
    .from(chapterSettings)
    .where(
      inArray(chapterSettings.name, [
        "sendingEmail",
        "calendarEmail",
        "filesEmail",
      ]),
    );
  return Object.fromEntries(rows.map((r) => [r.name, r.value]));
}

/**
 * The term today falls in, since a grant counts only inside one. Between terms
 * it makes a short one that stops before the next begins, as terms can't overlap.
 */
async function termToday() {
  const db = getDb();
  const today = chapterToday("America/Los_Angeles");
  const [current] = await db
    .select({ id: terms.id })
    .from(terms)
    .where(and(lte(terms.startsOn, today), gte(terms.endsOn, today)));
  if (current) return { id: current.id, made: false };
  const tomorrow = new Date(Date.parse(today) + 86_400_000)
    .toISOString()
    .slice(0, 10);
  const starting = await db
    .select({ id: terms.id })
    .from(terms)
    .where(and(gt(terms.startsOn, today), lte(terms.startsOn, tomorrow)));
  const [made] = await db
    .insert(terms)
    .values({
      name: `Between terms ${tag()}`,
      startsOn: today,
      endsOn: starting.length ? today : tomorrow,
    })
    .returning({ id: terms.id });
  return { id: made!.id, made: true };
}

const reconnect = (page: Page) =>
  page
    .getByRole("link", { name: "Reconnect" })
    .or(page.getByRole("button", { name: "Reconnect" }));

/** The tokens the fake Google has been asked to revoke for this account. */
async function revokedFor(address: string): Promise<string[]> {
  return (
    await fetch(`${FAKE}/__fake/revoked?address=${encodeURIComponent(address)}`)
  ).json();
}

async function expectNoAccess(page: Page, path: string) {
  const res = await page.goto(path);
  const text = (await page.locator("body").innerText()).toLowerCase();
  const refused =
    [403, 404].includes(res?.status() ?? 0) ||
    /not found|don.t have permission|no permission/.test(text);
  expect(refused, `${path} refuses this member`).toBe(true);
  await expect(page.getByText("Continue with Google")).toHaveCount(0);
  await expect(page.getByText("Reconnect")).toHaveCount(0);
}

test("Confirm an admin who signs in as the sending account on Google's screen has HQ save its token and show it connected", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(SCREEN);
  await expect(
    page.getByRole("heading", { name: "Google connection" }).first(),
  ).toBeVisible();
  await expect(page.getByText("HQ's Google accounts")).toBeVisible();
  await expect(box(page).getByText(ADDRESS.sending)).toBeVisible();
  await expect(box(page).getByText(ADDRESS.calendar)).toBeVisible();
  await expect(box(page).getByText("Not connected")).toHaveCount(2);
  await expect(box(page).getByText("Not set up")).toHaveCount(1);

  await click(accountButton(page, "sending", "Continue with Google"));
  await signInOnGoogle(page, ADDRESS.sending);

  // Back on the screen, the sending account connected and the calendar one not.
  await page.waitForURL(new RegExp(`${SCREEN}`));
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      new RegExp(`Connected [A-Z][a-z]{2} \\d{1,2} by ${ADMIN_NAME}`),
    ),
  ).toBeVisible();
  await expect(box(page).getByText("Not connected")).toHaveCount(1);
  await shot(page, testInfo, "sending-account-connected");

  // Google was asked only for the sending account's permissions, through the internal client.
  const [asked] = await authRequests(ADDRESS.sending);
  expect(asked.get("client_id")).toBe(INTERNAL_CLIENT_ID);
  expect((asked.get("scope") ?? "").split(" ").filter(Boolean).sort()).toEqual(
    [...SENDING_SCOPES, ...IDENTITY_SCOPES].sort(),
  );

  // HQ kept the account's token, encrypted, and the permissions Google gave.
  const saved = await savedConnection("sending");
  expect(saved?.email).toBe(ADDRESS.sending);
  expect(saved?.brokenAt).toBeNull();
  expect(saved?.refreshToken).toBeTruthy();
  expect(saved?.refreshToken).not.toContain(`refresh-${ADDRESS.sending}`);
  expect([...(saved?.scopes ?? [])].sort()).toEqual([...SENDING_SCOPES].sort());
  expect(await savedConnection("calendar")).toBeNull();
});

test("Confirm an account with no address set in the chapter's settings shows no Continue with Google button", async ({
  context,
  page,
}) => {
  await setAddresses(false);
  await signIn(context, SEEDED.admin);
  await page.goto(SCREEN);
  await expect(box(page).getByText("Not set up")).toHaveCount(3);
  await expect(
    box(page).getByText("No address yet. Add it below."),
  ).toHaveCount(3);
  await expect(
    page.getByRole("button", { name: "Continue with Google" }),
  ).toHaveCount(0);
  await expect(page.getByText(ADDRESS.sending)).toHaveCount(0);
});

test("Confirm an admin can connect the calendar account too, asking Google only for the calendar account's permissions", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(SCREEN);
  await click(accountButton(page, "calendar", "Continue with Google"));
  await signInOnGoogle(page, ADDRESS.calendar);

  await page.waitForURL(new RegExp(`${SCREEN}`));
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      new RegExp(`Connected [A-Z][a-z]{2} \\d{1,2} by ${ADMIN_NAME}`),
    ),
  ).toBeVisible();
  await shot(page, testInfo, "calendar-account-connected");

  const [asked] = await authRequests(ADDRESS.calendar);
  expect(asked.get("client_id")).toBe(INTERNAL_CLIENT_ID);
  const scopes = (asked.get("scope") ?? "").split(" ").filter(Boolean);
  for (const scope of CALENDAR_SCOPES) expect(scopes).toContain(scope);
  for (const scope of scopes)
    expect([
      ...CALENDAR_SCOPES,
      CALENDAR_MAY_ALSO,
      ...IDENTITY_SCOPES,
    ]).toContain(scope);
  expect((await savedConnection("calendar"))?.email).toBe(ADDRESS.calendar);
  expect(await savedConnection("sending")).toBeNull();
});

test("Confirm signing in as a different account, or with one of Google's boxes left unticked, is refused, saying which account HQ expected or which permission is missing, and nothing is saved", async ({
  context,
  page,
}, testInfo) => {
  const other = "priya.raman@example.test";
  const revokedBefore = (await revokedFor(other)).length;
  await signIn(context, SEEDED.admin);
  await page.goto(SCREEN);
  await click(accountButton(page, "sending", "Continue with Google"));
  await signInOnGoogle(page, other);

  await page.waitForURL(new RegExp(`${SCREEN}`));
  await expect(
    page.getByText(
      `You signed in as ${other}. Sign in as ${ADDRESS.sending} to connect the sending account.`,
    ),
  ).toBeVisible();
  await expect(
    page
      .getByRole("button", { name: "Try again" })
      .or(page.getByRole("link", { name: "Try again" })),
  ).toBeVisible();
  await expect(box(page).getByText("Not connected")).toHaveCount(2);
  await shot(page, testInfo, "wrong-account-refused");
  expect(await savedConnection("sending")).toBeNull();
  // Not one of the app's accounts, so the access it just gave is handed back.
  expect((await revokedFor(other)).length).toBe(revokedBefore + 1);

  // The right account this time, but with one permission's box unticked:
  // Google sends the admin back as if all were well.
  const tryAgain = page
    .getByRole("main")
    .getByRole("button", { name: "Try again" });
  await click(tryAgain);
  await page.waitForURL(new RegExp(`localhost:\\d+/o/oauth2/v2/auth`));
  await page.getByLabel("Google account").fill(ADDRESS.sending);
  await page
    .getByRole("checkbox", { name: "View your email messages and settings" })
    .uncheck();
  await click(page.getByRole("button", { name: "Allow" }));

  await page.waitForURL(new RegExp(`${SCREEN}`));
  const main = page.getByRole("main");
  const missing = main
    .getByRole("alert")
    .or(main.getByRole("status"))
    .filter({ hasText: "View your email messages and settings" });
  await expect(missing).toBeVisible();
  await expect(missing).not.toContainText("Send email on your behalf");
  await expect(tryAgain).toBeVisible();
  await expect(box(page).getByText("Not connected")).toHaveCount(2);
  await shot(page, testInfo, "missing-permission-refused");
  expect(await savedConnection("sending")).toBeNull();

  // Trying again with every box ticked connects the account.
  await click(tryAgain);
  await signInOnGoogle(page, ADDRESS.sending);
  await page.waitForURL(new RegExp(`${SCREEN}`));
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  expect(
    [...((await savedConnection("sending"))?.scopes ?? [])].sort(),
  ).toEqual([...SENDING_SCOPES].sort());
});

test("Confirm signing in as the sending account for the calendar account is refused without taking back the sending account's access", async ({
  context,
  page,
}) => {
  await seedConnection("sending", false);
  const revokedBefore = await revokedFor(ADDRESS.sending);
  await signIn(context, SEEDED.admin);
  await page.goto(SCREEN);
  await click(accountButton(page, "calendar", "Continue with Google"));
  await signInOnGoogle(page, ADDRESS.sending);

  await page.waitForURL(new RegExp(`${SCREEN}`));
  await expect(
    page.getByText(
      `You signed in as ${ADDRESS.sending}. Sign in as ${ADDRESS.calendar} to connect the calendar account.`,
    ),
  ).toBeVisible();
  await expect(
    box(page)
      .getByRole("listitem")
      .filter({ hasText: "Sending account" })
      .getByText("Connected", { exact: true }),
  ).toBeVisible();
  // Google ends everything an account has given when one token is revoked.
  expect(await revokedFor(ADDRESS.sending)).toEqual(revokedBefore);
  expect((await savedConnection("sending"))?.brokenAt).toBeNull();
  expect(await savedConnection("calendar")).toBeNull();
});

test("Confirm a revoked sending account shows Reconnect and how many emails are waiting", async ({
  context,
  page,
}, testInfo) => {
  await seedConnection("sending", true);
  await seedConnection("calendar", false);
  await queueWaiting("sending", 3);
  await queueNotCounted("sending");
  await signIn(context, SEEDED.admin);
  await page.goto(SCREEN);

  await expect(page.getByText("Disconnected", { exact: true })).toBeVisible();
  await expect(page.getByText(BROKEN_TEXT)).toBeVisible();
  await expect(page.getByText("3 emails are waiting to go out.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reconnect" })).toHaveCount(1);
  // The calendar account is fine, so it has no button and no count.
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await expect(
    page.getByText(/calendar changes? (is|are) waiting/),
  ).toHaveCount(0);
  await shot(page, testInfo, "sending-account-disconnected");
});

test("Confirm a revoked calendar account shows Reconnect and how many calendar changes are waiting", async ({
  context,
  page,
}, testInfo) => {
  await seedConnection("sending", false);
  await seedConnection("calendar", true);
  await queueWaiting("calendar", 2);
  await queueNotCounted("calendar");
  await signIn(context, SEEDED.admin);
  await page.goto(SCREEN);

  await expect(page.getByText("Disconnected", { exact: true })).toBeVisible();
  await expect(page.getByText(BROKEN_TEXT)).toBeVisible();
  await expect(page.getByText("2 calendar changes are waiting.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reconnect" })).toHaveCount(1);
  await expect(page.getByText(/emails? (is|are) waiting/)).toHaveCount(0);
  await shot(page, testInfo, "calendar-account-disconnected");
});

test("Confirm a broken connection shows admins a warning on every page except the Google connection screen itself", async ({
  context,
  page,
}, testInfo) => {
  await seedConnection("sending", true);
  await seedConnection("calendar", false);
  await queueWaiting("sending", 3);
  await signIn(context, SEEDED.admin);

  for (const path of [
    "/",
    "/settings",
    "/events",
    "/search",
    "/settings/chapter/general",
  ]) {
    await page.goto(path);
    await expect(page.getByText("HQ can't send email.")).toBeVisible();
    await expect(
      page.getByText(
        "Google ended its access to the sending account. 3 emails are waiting.",
      ),
    ).toBeVisible();
    await expect(reconnect(page).first()).toHaveAttribute(
      "href",
      /\/settings\/chapter\/google$/,
    );
  }
  await shot(page, testInfo, "admin-warning");

  // Not on the Google connection screen itself.
  await page.goto(SCREEN);
  await expect(page.getByText("HQ can't send email.")).toHaveCount(0);
});

test("Confirm reconnecting clears the warning and says the waiting emails are going out", async ({
  context,
  page,
}, testInfo) => {
  await seedConnection("sending", true);
  await seedConnection("calendar", false);
  await queueWaiting("sending", 3);
  await signIn(context, SEEDED.admin);
  await page.goto(SCREEN);
  await click(accountButton(page, "sending", "Reconnect"));
  await signInOnGoogle(page, ADDRESS.sending);
  await page.waitForURL(new RegExp(`${SCREEN}`));
  await expect(
    page.getByText("Reconnected. HQ is sending 3 waiting emails now."),
  ).toBeVisible();
  await shot(page, testInfo, "reconnected");
  expect((await savedConnection("sending"))?.brokenAt).toBeNull();
  await page.goto("/settings");
  await expect(page.getByText("HQ can't send email.")).toHaveCount(0);
});

test("Confirm the warning names both accounts when both connections are broken, and members who can't reconnect don't see it", async ({
  context,
  page,
}) => {
  await seedConnection("sending", true);
  await seedConnection("calendar", true);
  await queueWaiting("sending", 1);
  await queueWaiting("calendar", 1);
  await signIn(context, SEEDED.admin);
  await page.goto("/settings");
  await expect(page.getByText("HQ lost its Google connection.")).toBeVisible();
  await expect(
    page.getByText(
      "Email and calendar changes are waiting until it's reconnected.",
    ),
  ).toBeVisible();
  await expect(reconnect(page).first()).toBeVisible();

  // The executive board doesn't hold "Manage HQ's Google connection".
  await context.clearCookies();
  await signIn(context, SEEDED.exec);
  await page.goto("/settings");
  await expect(page.getByText("HQ lost its Google connection.")).toHaveCount(0);
  await expect(page.getByText("HQ can't send email.")).toHaveCount(0);
});

test('Confirm a member without "Manage HQ\'s Google connection" is refused on the screen', async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  await page.goto(SCREEN);
  await expect(
    page.getByRole("heading", { name: "Google connection" }).first(),
  ).toBeVisible();
  await context.clearCookies();
  await signIn(context, SEEDED.exec);
  await expectNoAccess(page, SCREEN);
  await context.clearCookies();
  await signIn(context, SEEDED.plain);
  await expectNoAccess(page, SCREEN);
});

test("Confirm a member without the permission can't finish connecting an account by calling the return address, and nothing is saved", async ({
  browser,
  context,
  page,
}) => {
  // An admin gets all the way through Google's screen, but the return trip is
  // caught on the way: the fake's redirect back to HQ is read, not followed.
  let returnUrl = "";
  await page.route("**/o/oauth2/v2/auth/decision", async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    returnUrl = response.headers()["location"] ?? "";
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      body: '<!doctype html><html lang="en"><head><title>Held back</title></head><body><main><p>The return trip to HQ is held back.</p></main></body></html>',
    });
  });
  await signIn(context, SEEDED.admin);
  await page.goto(SCREEN);
  await click(accountButton(page, "sending", "Continue with Google"));
  await signInOnGoogle(page, ADDRESS.sending);
  await expect.poll(() => returnUrl).toContain("/api/google/callback");
  expect(await savedConnection("sending")).toBeNull();

  // Someone without the permission opens that same address.
  const other = await browser.newContext({
    baseURL: new URL(returnUrl).origin,
  });
  try {
    await signIn(other, SEEDED.exec);
    await other.request.get(returnUrl, { maxRedirects: 0 });
    expect(await savedConnection("sending")).toBeNull();

    // Neither does being signed out get anywhere.
    const anonymous = await browser.newContext({
      baseURL: new URL(returnUrl).origin,
    });
    try {
      await anonymous.request.get(returnUrl, { maxRedirects: 0 });
      expect(await savedConnection("sending")).toBeNull();
    } finally {
      await anonymous.close();
    }
  } finally {
    await other.close();
  }
});

// ---- the accounts' addresses -----------------------------------------------------

test("Confirm an admin can type the three account addresses, save them and then connect the sending account", async ({
  context,
  page,
}, testInfo) => {
  const files = "files@example.test";
  await setAddresses(false);
  await signIn(context, SEEDED.admin);
  await page.goto(SCREEN);
  await expect(
    page.getByRole("heading", { name: "Account addresses" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeVisible();
  await expect(box(page).getByText("Not set up", { exact: true })).toHaveCount(
    3,
  );
  await expect(
    box(page).getByText("No address yet. Add it below."),
  ).toHaveCount(3);
  await page.evaluate(() => {
    document.body.dataset.sameLoad = "yes";
  });
  await field(page, "sending").fill(ADDRESS.sending);
  await field(page, "calendar").fill(ADDRESS.calendar);
  await field(page, "files").fill(files);
  await save(page);

  await expect(toast(page, "Saved. Next, connect each account.")).toBeVisible();
  // The box above shows them, with a button each, on the same page load.
  for (const address of [ADDRESS.sending, ADDRESS.calendar, files])
    await expect(box(page).getByText(address)).toBeVisible();
  await expect(
    box(page).getByText("Not connected", { exact: true }),
  ).toHaveCount(3);
  await expect(
    page.getByRole("button", { name: "Continue with Google" }),
  ).toHaveCount(3);
  await expect(page.locator("body")).toHaveAttribute("data-same-load", "yes");
  await shot(page, testInfo, "account-addresses-saved");
  expect(await savedAddresses()).toEqual({
    sendingEmail: ADDRESS.sending,
    calendarEmail: ADDRESS.calendar,
    filesEmail: files,
  });

  await click(accountButton(page, "sending", "Continue with Google"));
  await signInOnGoogle(page, ADDRESS.sending);
  await page.waitForURL(new RegExp(`${SCREEN}`));
  await expect(box(page).getByText("Connected", { exact: true })).toBeVisible();
  expect((await savedConnection("sending"))?.email).toBe(ADDRESS.sending);
});

test("Confirm saving one account's address says which account to connect next", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  for (const account of ["sending", "calendar", "files"] as const) {
    await page.goto(SCREEN);
    await field(page, account).fill(`new-${account}@example.test`);
    await save(page);
    await expect(
      toast(page, `Saved. Next, connect the ${account} account.`),
    ).toBeVisible();
  }
});

test("Confirm something that isn't an email address, or an emptied one, shows an error under its field, takes focus and saves nothing", async ({
  context,
  page,
}, testInfo) => {
  const before = {
    sendingEmail: ADDRESS.sending,
    calendarEmail: ADDRESS.calendar,
  };
  // A saved address can't be emptied, whether its account is connected or not.
  await seedConnection("calendar", false);
  await signIn(context, SEEDED.admin);
  for (const [account, value, error] of [
    ["sending", "not-an-address", NOT_AN_ADDRESS],
    ["sending", "", NEEDS_ADDRESS],
    ["calendar", "", NEEDS_ADDRESS],
  ] as const) {
    await page.goto(SCREEN);
    const other = account === "sending" ? "calendar" : "sending";
    await field(page, other).fill("dates@example.test");
    await field(page, account).fill(value);
    await save(page);
    // One error only: the files address, never set, may stay empty.
    await expect(page.getByText(error)).toHaveCount(1);
    await expect(field(page, account)).toHaveAccessibleDescription(
      new RegExp(escapeRegExp(error)),
    );
    await expect(field(page, account)).toBeFocused();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText(/^Saved\./)).toHaveCount(0);
    expect(await savedAddresses()).toEqual(before);
    if (error === NEEDS_ADDRESS) {
      // With the field on screen, clear of anything fixed over the page.
      await field(page, account).scrollIntoViewIfNeeded();
      await shot(page, testInfo, `account-address-emptied-${account}`);
    } else await shot(page, testInfo, "account-address-invalid");
  }
});

test("Confirm changing a connected account's address asks first, and then shows the wrong account until it's reconnected as the new one", async ({
  context,
  page,
}, testInfo) => {
  const next = "announcements@example.test";
  const dates = "dates@example.test";
  const capitals = ADDRESS.sending.toUpperCase();
  await seedConnection("sending", false);
  await seedConnection("calendar", true);
  await signIn(context, SEEDED.admin);
  await page.goto(SCREEN);

  // Only the letter case differs: nothing to ask, and nothing to connect.
  await field(page, "sending").fill(capitals);
  await save(page);
  await expect(toast(page, "Saved.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(box(page).getByText("Connected", { exact: true })).toBeVisible();

  // Two accounts at once, one of them one Google ended access to.
  await page.goto(SCREEN);
  await field(page, "sending").fill(next);
  await field(page, "calendar").fill(dates);
  await save(page);
  const both = question(page, "Change 2 accounts?");
  await expect(
    both.getByText("HQ stops using the old ones now."),
  ).toBeVisible();
  const items = both.getByRole("listitem");
  await expect(items).toHaveCount(2);
  const sendingItem = items.filter({ hasText: "Sending account" });
  await expect(
    sendingItem.getByText(`Emails wait until you connect ${next}.`),
  ).toBeVisible();
  const calendarItem = items.filter({ hasText: "Calendar account" });
  await expect(
    calendarItem.getByText(
      `Calendar changes wait until you connect ${dates}. The calendars HQ already made stay in ${ADDRESS.calendar}, where HQ can't update them anymore.`,
    ),
  ).toBeVisible();
  await expect(
    both.getByRole("button", { name: "Change addresses" }),
  ).toBeVisible();
  await expect(both.getByRole("button", { name: "Cancel" })).toBeFocused();
  await shot(page, testInfo, "change-two-accounts-asks");
  await click(both.getByRole("button", { name: "Cancel" }));
  await expect(both).toHaveCount(0);
  expect(await savedAddresses()).toEqual({
    sendingEmail: capitals,
    calendarEmail: ADDRESS.calendar,
  });

  await page.goto(SCREEN);
  await field(page, "sending").fill(next);
  await save(page);
  const one = question(page, "Change the sending account?");
  await expect(
    one.getByText(
      `From now on HQ uses only ${next}. Emails wait until you connect it.`,
    ),
  ).toBeVisible();
  await expect(one.getByRole("button", { name: "Cancel" })).toBeFocused();
  await shot(page, testInfo, "change-sending-account-asks");
  await click(one.getByRole("button", { name: "Change address" }));
  await expect(one).toHaveCount(0);
  await expect(
    toast(page, "Saved. Next, connect the sending account."),
  ).toBeVisible();
  await expect(
    box(page).getByText("Wrong account", { exact: true }),
  ).toBeVisible();
  await expect(
    box(page).getByText(`Connected as ${ADDRESS.sending}, not ${next}.`),
  ).toBeVisible();
  expect((await savedAddresses()).sendingEmail).toBe(next);
  await shot(page, testInfo, "sending-account-address-changed");

  // Already the wrong account, so it has stopped: changing it again doesn't ask.
  const third = "updates@example.test";
  await page.goto(SCREEN);
  await field(page, "sending").fill(third);
  await save(page);
  await expect(
    toast(page, "Saved. Next, connect the sending account."),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect((await savedAddresses()).sendingEmail).toBe(third);

  await click(accountButton(page, "sending", "Reconnect"));
  await signInOnGoogle(page, third);
  await page.waitForURL(new RegExp(`${SCREEN}`));
  await expect(box(page).getByText("Connected", { exact: true })).toBeVisible();
  await expect(box(page).getByText("Wrong account")).toHaveCount(0);
  expect((await savedConnection("sending"))?.email).toBe(third);
});

test("Confirm changing an address back to the connected account says how much waiting work HQ is now doing", async ({
  context,
  page,
}, testInfo) => {
  await seedConnection("sending", false);
  await seedConnection("calendar", false);
  await signIn(context, SEEDED.admin);

  /** Both accounts stopped again, then these changed back in one save. */
  const changeBack = async (...accounts: ("sending" | "calendar")[]) => {
    await putAddress("sendingEmail", "announcements@example.test");
    await putAddress("calendarEmail", "dates@example.test");
    await page.goto(SCREEN);
    for (const account of accounts)
      await field(page, account).fill(ADDRESS[account]);
    await save(page);
  };

  await queueWaiting("sending", 1);
  await queueWaiting("calendar", 1);
  await changeBack("sending", "calendar");
  await expect(
    toast(
      page,
      "Saved. HQ is sending 1 waiting email and making 1 waiting calendar change now.",
    ),
  ).toBeVisible();
  await shot(page, testInfo, "addresses-changed-back-one-each");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(box(page).getByText("Connected", { exact: true })).toHaveCount(
    2,
  );

  // One kind alone is worded on its own.
  await changeBack("sending");
  await expect(
    toast(page, "Saved. HQ is sending 1 waiting email now."),
  ).toBeVisible();
  await queueWaiting("calendar", 1);
  await changeBack("calendar");
  await expect(
    toast(page, "Saved. HQ is making 2 waiting calendar changes now."),
  ).toBeVisible();

  await queueWaiting("sending", 2);
  await changeBack("sending", "calendar");
  await expect(
    toast(
      page,
      "Saved. HQ is sending 3 waiting emails and making 2 waiting calendar changes now.",
    ),
  ).toBeVisible();
  await shot(page, testInfo, "addresses-changed-back-several");
});

test("Confirm a field nobody has touched takes an address someone else saved, and doesn't put the old one back", async ({
  context,
  page,
}) => {
  const theirs = "dates@example.test";
  await signIn(context, SEEDED.admin);
  await page.goto(SCREEN);
  await expect(field(page, "calendar")).toHaveValue(ADDRESS.calendar);
  // Someone else saves a new calendar address while this page is open.
  await putAddress("calendarEmail", theirs);

  await field(page, "sending").fill("announcements@example.test");
  await save(page);
  await expect(field(page, "calendar")).toHaveValue(theirs);

  await field(page, "sending").fill("updates@example.test");
  await save(page);
  await expect
    .poll(async () => (await savedAddresses()).sendingEmail)
    .toBe("updates@example.test");
  expect((await savedAddresses()).calendarEmail).toBe(theirs);
});

test("Confirm someone who can manage the Google connection but not change chapter settings sees no address fields", async ({
  context,
  page,
}, testInfo) => {
  const db = getDb();
  const mark = tag();
  const member = await makeMember({
    lastName: `Connector${mark}`,
    signIn: true,
  });
  const term = await termToday();
  const [role] = await db
    .insert(roles)
    .values({ name: `Connector ${mark}` })
    .returning({ id: roles.id });
  try {
    await db.insert(rolePermissions).values({
      roleId: role!.id,
      permission: "manage-hqs-google-connection",
    });
    await db
      .insert(grants)
      .values({ roleId: role!.id, termId: term.id, memberId: member.id });
    await signIn(context, member.email);
    await page.goto(SCREEN);

    await expect(box(page).getByText(ADDRESS.sending)).toBeVisible();
    // The files account has no address, and there is nowhere below to add it.
    await expect(
      box(page).getByText("No address yet.", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Add it below.")).toHaveCount(0);
    await expect(
      page.getByText(
        "You also need Change chapter settings to change these addresses.",
      ),
    ).toBeVisible();
    await expect(page.getByRole("textbox", { name: /account$/ })).toHaveCount(
      0,
    );
    await expect(
      page.getByRole("heading", { name: "Account addresses" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Save changes" }),
    ).toHaveCount(0);
    await shot(page, testInfo, "google-connection-without-addresses");
  } finally {
    await db.delete(grants).where(eq(grants.roleId, role!.id));
    await db
      .delete(rolePermissions)
      .where(eq(rolePermissions.roleId, role!.id));
    await db.delete(roles).where(eq(roles.id, role!.id));
    if (term.made) await db.delete(terms).where(eq(terms.id, term.id));
  }
});

// ---- a permission the app asks for that an account doesn't have ------------------

const NEEDS_PERMISSION = "HQ needs a permission it didn't ask for before.";

/** A connected account whose saved permissions lack one the app asks for. */
async function connectedWithLess(account: "sending" | "calendar") {
  await seedConnection(account, false);
  await getDb()
    .update(googleConnections)
    .set({
      scopes: [
        account === "sending"
          ? SENDING_SCOPES[0]!
          : "https://www.googleapis.com/auth/calendar.app.created",
      ],
    })
    .where(eq(googleConnections.account, account));
}

const accountRow = (page: Page, name: string) =>
  box(page).getByRole("listitem").filter({ hasText: name });

test("Confirm an account without a permission the app asks for says it needs reconnecting, and reconnecting puts it right", async ({
  context,
  page,
}, testInfo) => {
  await connectedWithLess("calendar");
  await queueWaiting("calendar", 2);
  await signIn(context, SEEDED.admin);
  await page.goto(SCREEN);

  const row = accountRow(page, "Calendar account");
  await expect(
    row.getByText("Needs reconnecting", { exact: true }),
  ).toBeVisible();
  await expect(row.getByText(NEEDS_PERMISSION)).toBeVisible();
  await expect(row.getByText("Connected", { exact: true })).toHaveCount(0);
  await shot(page, testInfo, "calendar-account-needs-reconnecting");

  await click(row.getByRole("button", { name: "Reconnect" }));
  await signInOnGoogle(page, ADDRESS.calendar);
  await page.waitForURL(new RegExp(`${SCREEN}`));
  await expect(
    page.getByText("Reconnected. HQ is making 2 waiting calendar changes now."),
  ).toBeVisible();
  await expect(row.getByText("Connected", { exact: true })).toBeVisible();
  await expect(row.getByText("Needs reconnecting")).toHaveCount(0);
  await expect(row.getByText(NEEDS_PERMISSION)).toHaveCount(0);
});

test("Confirm reconnecting with one piece of work waiting says so in the singular", async ({
  context,
  page,
}) => {
  await seedConnection("sending", true);
  await seedConnection("calendar", true);
  await queueWaiting("sending", 1);
  await queueWaiting("calendar", 1);
  await signIn(context, SEEDED.admin);

  for (const [account, message] of [
    ["sending", "Reconnected. HQ is sending 1 waiting email now."],
    ["calendar", "Reconnected. HQ is making 1 waiting calendar change now."],
  ] as const) {
    await page.goto(SCREEN);
    const name = account === "sending" ? "Sending account" : "Calendar account";
    await click(
      accountRow(page, name).getByRole("button", { name: "Reconnect" }),
    );
    await signInOnGoogle(page, ADDRESS[account]);
    await page.waitForURL(new RegExp(`${SCREEN}`));
    await expect(page.getByText(message)).toBeVisible();
  }
});

// ---- a saved sign-in the app can't read ------------------------------------------

test("Confirm an account whose saved sign-in can't be read shows Disconnected and says so, and reconnecting sends what waited", async ({
  context,
  page,
}, testInfo) => {
  await saveConnection("sending", ADDRESS.sending, OTHER_KEY);
  await seedConnection("calendar", false);
  await queueWaiting("sending", 3);
  await signIn(context, SEEDED.admin);

  await page.goto("/settings");
  await expect(page.getByText("HQ can't send email.")).toBeVisible();
  await expect(
    page.getByText(
      "Its saved sign-in to the sending account doesn't work anymore. 3 emails are waiting.",
    ),
  ).toBeVisible();
  await expect(reconnect(page).first()).toHaveAttribute(
    "href",
    /\/settings\/chapter\/google$/,
  );

  await page.goto(SCREEN);
  const row = accountRow(page, "Sending account");
  await expect(row.getByText("Disconnected", { exact: true })).toBeVisible();
  await expect(row.getByText(UNREADABLE)).toBeVisible();
  await expect(row.getByText("3 emails are waiting to go out.")).toBeVisible();
  // HQ can't know when it stopped working, so no date.
  await expect(row.getByText(/Google ended|Connected [A-Z]/)).toHaveCount(0);
  await expect(
    accountRow(page, "Calendar account").getByText("Connected", {
      exact: true,
    }),
  ).toBeVisible();
  await shot(page, testInfo, "sending-account-unreadable");

  await click(row.getByRole("button", { name: "Reconnect" }));
  await signInOnGoogle(page, ADDRESS.sending);
  await page.waitForURL(new RegExp(`${SCREEN}`));
  await expect(
    page.getByText("Reconnected. HQ is sending 3 waiting emails now."),
  ).toBeVisible();
  await expect(row.getByText("Connected", { exact: true })).toBeVisible();
  await expect(row.getByText(UNREADABLE)).toHaveCount(0);
});

test("Confirm the warning counts accounts that can't be read as needing reconnecting, and an ended access is still said first", async ({
  context,
  page,
}) => {
  await putAddress("filesEmail", "files@example.test");
  await saveConnection("sending", ADDRESS.sending, OTHER_KEY);
  await saveConnection("files", "files@example.test", OTHER_KEY);
  await signIn(context, SEEDED.admin);
  await page.goto("/settings");
  await expect(
    page.getByText("2 of HQ's accounts need reconnecting."),
  ).toBeVisible();
  await expect(page.getByText(/Google ended its access/)).toHaveCount(0);

  await getDb()
    .update(googleConnections)
    .set({ brokenAt: BROKEN_AT })
    .where(eq(googleConnections.account, "sending"));
  await page.goto(SCREEN);
  const row = accountRow(page, "Sending account");
  await expect(row.getByText(BROKEN_TEXT)).toBeVisible();
  await expect(row.getByText(UNREADABLE)).toHaveCount(0);
  await expect(
    accountRow(page, "Files account").getByText(UNREADABLE),
  ).toBeVisible();
});

// ---- the files account ----------------------------------------------------------

const FILES = "files@example.test";
const UPLOADS_OFF = "Uploads to shared files are off.";

filesTest(
  "Confirm an admin can connect the files account, asking Google only for the files HQ makes or is given, through the internal project",
  async ({ context, page }, testInfo) => {
    await setSetting("filesEmail", FILES);
    await signIn(context, SEEDED.admin);
    await page.goto(SCREEN);
    await expect(
      box(page).getByText("Files account", { exact: true }),
    ).toBeVisible();
    await expect(box(page).getByText(FILES)).toBeVisible();
    await expect(
      page.getByText("Uploads files to the chapter's shared files."),
    ).toBeVisible();
    await click(
      page.getByRole("button", { name: "Continue with Google" }).last(),
    );
    await signInOnGoogle(page, FILES);

    await page.waitForURL(new RegExp(`${SCREEN}`));
    await expect(page.getByText("Connected", { exact: true })).toBeVisible();
    await expect(box(page).getByText("Not connected")).toHaveCount(2);
    await shot(page, testInfo, "files-account-connected");

    const asked = (await authRequests(FILES)).at(-1)!;
    expect(asked.get("client_id")).toBe(INTERNAL_CLIENT_ID);
    expect(
      (asked.get("scope") ?? "").split(" ").filter(Boolean).sort(),
    ).toEqual([DRIVE_FILE_SCOPE, ...IDENTITY_SCOPES].sort());
    const saved = await savedConnection("files" as "sending");
    expect(saved?.email).toBe(FILES);
    expect(saved?.scopes).toEqual([DRIVE_FILE_SCOPE]);
  },
);

filesTest(
  "Confirm the Google connection screen and the admins' warning say uploads are off when the files account lost access or is the wrong account",
  async ({ context, page }, testInfo) => {
    const wrong = "priya.raman@example.test";
    await setSetting("filesEmail", FILES);
    await connectFiles(FILES);
    await breakFiles(BROKEN_AT);
    await signIn(context, SEEDED.admin);
    await page.goto(SCREEN);
    await expect(page.getByText("Disconnected", { exact: true })).toBeVisible();
    await expect(page.getByText(BROKEN_TEXT)).toBeVisible();
    await expect(page.getByText(UPLOADS_OFF)).toBeVisible();
    await expect(page.getByRole("button", { name: "Reconnect" })).toHaveCount(
      1,
    );
    await shot(page, testInfo, "files-account-disconnected");
    await page.goto("/settings");
    await expect(page.getByText("HQ can't upload files.")).toBeVisible();
    await expect(
      page.getByText(
        `Google ended its access to the files account. ${UPLOADS_OFF}`,
      ),
    ).toBeVisible();
    await expect(reconnect(page).first()).toHaveAttribute(
      "href",
      /\/settings\/chapter\/google$/,
    );

    await connectFiles(wrong);
    await page.goto(SCREEN);
    await expect(
      page.getByText("Wrong account", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(`Connected as ${wrong}, not ${FILES}.`),
    ).toBeVisible();
    await expect(page.getByText(UPLOADS_OFF)).toBeVisible();
    await shot(page, testInfo, "files-account-wrong");
    await page.goto("/settings");
    await expect(
      page.getByText(
        "The files account is connected as the wrong Google account.",
      ),
    ).toBeVisible();

    // Signing in again as the right account puts it right.
    await page.goto(SCREEN);
    await click(page.getByRole("button", { name: "Reconnect" }));
    await signInOnGoogle(page, FILES);
    await page.waitForURL(new RegExp(`${SCREEN}`));
    await expect(page.getByText("Connected", { exact: true })).toBeVisible();
    await expect(page.getByText(UPLOADS_OFF)).toHaveCount(0);
  },
);

test("Confirm on a phone at 200% each account's row with Continue with Google keeps its words at least 100px wide, with the button whole and under them", async ({}, testInfo) => {
  test.skip(testInfo.project.name.startsWith("desktop"), "Phone rules");
  const { context, close } = await largeTextBrowser("browser", {
    ...devices["Pixel 7"],
    viewport: { width: 390, height: 844 },
  });
  try {
    await signIn(context, SEEDED.admin);
    const page = await context.newPage();
    await page.goto(SCREEN);
    const rows = box(page)
      .getByRole("listitem")
      .filter({
        has: page.getByRole("button", { name: "Continue with Google" }),
      });
    // The sending and calendar accounts have an address and aren't connected.
    await expect(rows).toHaveCount(2);
    await enlarge(page, "browser");
    await shot(page, testInfo, "large-text-google-accounts");

    for (const row of await rows.all()) {
      const words = row.getByRole("paragraph");
      const name = (await words.first().textContent())!.trim();
      const button = row.getByRole("button", { name: "Continue with Google" });
      // Words squeezed to a letter a line are still inside the page, so their
      // width is what's measured.
      let bottom = 0;
      for (const line of await words.all()) {
        const at = (await line.boundingBox())!;
        expect
          .soft(at.width, `${name}: "${await line.textContent()}" width`)
          .toBeGreaterThanOrEqual(100);
        bottom = Math.max(bottom, at.y + at.height);
      }
      const at = (await button.boundingBox())!;
      expect
        .soft(at.y, `${name}: the button is under the words`)
        .toBeGreaterThanOrEqual(bottom - 1);
      expect.soft(await cutShort(button), `${name}: the button`).toEqual([]);
      expect.soft(at.x, `${name}: starts on screen`).toBeGreaterThanOrEqual(0);
      expect
        .soft(at.x + at.width, `${name}: ends on screen`)
        .toBeLessThanOrEqual(390);
    }
  } finally {
    await close();
  }
});
