import type { Page } from "@playwright/test";
import { inArray } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { chapterSettings } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { SEEDED, click, shot } from "./shell-helpers";
import {
  ADDRESS,
  ADMIN_NAME,
  BROKEN_TEXT,
  INTERNAL_CLIENT_ID,
  SCREEN,
  BROKEN_AT,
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
  sending: "Address for email",
  calendar: "Address for calendars",
  files: "Address for file uploads",
};
const NOT_AN_ADDRESS = "Enter an email address, like name@example.com.";

const field = (page: Page, account: keyof typeof FIELD) =>
  page.getByLabel(FIELD[account], { exact: true });
const save = (page: Page) =>
  click(page.getByRole("button", { name: "Save changes" }));
const saved = (page: Page) => page.getByText("Saved.", { exact: true }).first();
const question = (page: Page, name: string) =>
  page
    .getByRole("dialog", { name })
    .or(page.getByRole("alertdialog", { name }));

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

const reconnect = (page: Page) =>
  page
    .getByRole("link", { name: "Reconnect" })
    .or(page.getByRole("button", { name: "Reconnect" }));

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
  await expect(page.getByText(ADDRESS.sending)).toBeVisible();
  await expect(page.getByText(ADDRESS.calendar)).toBeVisible();
  await expect(page.getByText("Not connected")).toHaveCount(3);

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
  await expect(page.getByText("Not connected")).toHaveCount(2);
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
  await expect(page.getByText("No address set yet.")).toHaveCount(3);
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

test("Confirm signing in as a different account is refused, with a message saying which account HQ expected, and nothing is saved", async ({
  context,
  page,
}, testInfo) => {
  const other = "priya.raman@example.test";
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
  await expect(page.getByText("Not connected")).toHaveCount(3);
  await shot(page, testInfo, "wrong-account-refused");
  expect(await savedConnection("sending")).toBeNull();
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
    page.getByText("Reconnected. 3 waiting emails are going out now."),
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
  await page.evaluate(() => {
    document.body.dataset.sameLoad = "yes";
  });
  await field(page, "sending").fill(ADDRESS.sending);
  await field(page, "calendar").fill(ADDRESS.calendar);
  await field(page, "files").fill(files);
  await save(page);

  await expect(saved(page)).toBeVisible();
  // The box above shows them, with a button each, on the same page load.
  for (const address of [ADDRESS.sending, ADDRESS.calendar, files])
    await expect(page.getByText(address)).toBeVisible();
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
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  expect((await savedConnection("sending"))?.email).toBe(ADDRESS.sending);
});

test("Confirm something that isn't an email address, or an emptied one, shows an error under its field, takes focus and saves nothing", async ({
  context,
  page,
}, testInfo) => {
  const before = {
    sendingEmail: ADDRESS.sending,
    calendarEmail: ADDRESS.calendar,
  };
  await signIn(context, SEEDED.admin);
  for (const value of ["not-an-address", ""]) {
    await page.goto(SCREEN);
    await field(page, "calendar").fill("dates@example.test");
    await field(page, "sending").fill(value);
    await save(page);
    // One error only: the files address, never set, may stay empty.
    await expect(page.getByText(NOT_AN_ADDRESS)).toHaveCount(1);
    await expect(field(page, "sending")).toHaveAccessibleDescription(
      new RegExp("Enter an email address, like name@example\\.com\\."),
    );
    await expect(field(page, "sending")).toBeFocused();
    await expect(page.getByText("Saved.", { exact: true })).toHaveCount(0);
    expect(await savedAddresses()).toEqual(before);
  }
  await shot(page, testInfo, "account-address-invalid");
});

test("Confirm changing a connected account's address asks first, and then shows the wrong account until it's reconnected as the new one", async ({
  context,
  page,
}, testInfo) => {
  const next = "announcements@example.test";
  const capitals = ADDRESS.sending.toUpperCase();
  await seedConnection("sending", false);
  await seedConnection("calendar", true);
  await signIn(context, SEEDED.admin);
  await page.goto(SCREEN);

  // Only the letter case differs: nothing to ask.
  await field(page, "sending").fill(capitals);
  await save(page);
  await expect(saved(page)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();

  // Two accounts at once, one of them one Google ended access to.
  await page.goto(SCREEN);
  await field(page, "sending").fill(next);
  await field(page, "calendar").fill("dates@example.test");
  await save(page);
  const both = question(page, "Change these accounts?");
  await expect(
    both.getByRole("button", { name: "Change addresses" }),
  ).toBeVisible();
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
  await expect(one).toBeVisible();
  await shot(page, testInfo, "change-sending-account-asks");
  await click(one.getByRole("button", { name: "Change address" }));
  await expect(one).toHaveCount(0);
  await expect(page.getByText("Wrong account", { exact: true })).toBeVisible();
  await expect(
    page.getByText(`Connected as ${ADDRESS.sending}, not ${next}.`),
  ).toBeVisible();
  expect((await savedAddresses()).sendingEmail).toBe(next);
  await shot(page, testInfo, "sending-account-address-changed");

  await click(accountButton(page, "sending", "Reconnect"));
  await signInOnGoogle(page, next);
  await page.waitForURL(new RegExp(`${SCREEN}`));
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await expect(page.getByText("Wrong account")).toHaveCount(0);
  expect((await savedConnection("sending"))?.email).toBe(next);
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
    await expect(page.getByText("Files account")).toBeVisible();
    await expect(page.getByText(FILES)).toBeVisible();
    await expect(
      page.getByText("Uploads files to the chapter's shared files."),
    ).toBeVisible();
    await click(
      page.getByRole("button", { name: "Continue with Google" }).last(),
    );
    await signInOnGoogle(page, FILES);

    await page.waitForURL(new RegExp(`${SCREEN}`));
    await expect(page.getByText("Connected", { exact: true })).toBeVisible();
    await expect(page.getByText("Not connected")).toHaveCount(2);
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
