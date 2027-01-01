import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { BrowserContext, Page } from "@playwright/test";
import { and, eq, like, sql } from "drizzle-orm";
import { POPUPS_SHOWN_KEY } from "../../lib/announcements.ts";
import {
  FORGOT_EMAIL_KEY,
  RESET_REQUIRED_EMAIL_KEY,
} from "../../lib/sign-in.ts";
import { sessionCookies, signIn } from "../support/auth";
import { expect } from "../support/test";
import { NEEDS_EMAIL, test } from "./sending-account-helpers";
import { createAccount } from "../../server/accounts.ts";
import { getDb } from "../../server/db/index.ts";
import {
  accounts,
  members,
  outbox,
  rateLimits,
  sessions,
  sharedFiles,
  verifications,
} from "../../server/db/schema.ts";
import { makeMember as makeAdder, seedFile } from "./shared-files-helpers";
import { expectNoDialog } from "./discard-helpers";
import { click, control, isPhone, needsDatabase, shot } from "./shell-helpers";
import { asksBeforeLeaving, signOut } from "./sign-out-helpers";

// The sign-in screen at `/`, sign out, forgot and change password.
// Home is `/` itself (no /home), the account page is Settings > Account
// (/settings/account, its "Password" row opens /settings/account/password), and
// the site's address is in settings.
//
// Assumptions the build must meet:
// - The reset email is queued in the outbox (server/db/schema.ts `outbox`) as
//   kind "password-reset-email", with ids and the link and no copy of the
//   address: { requestId, accountId, url }. The tests find the row by the
//   account id (the payload text contains it, so only that is relied on) and
//   the link as the first absolute URL in that text containing
//   "reset-password" or "token=". Better Auth's own link
//   (/api/auth/reset-password/<token>, which redirects to the page with
//   ?token=) and a direct page link both work.
// - A request for an address with no account queues no "password-reset-email"
//   row: any row of that kind created by then must name an existing account.
// - Labels, headings and messages are the approved wording, word for word.
// - Reset links are Better Auth's: a verification row whose `value` is the
//   account's id (used by the "expired by time" test).
//
// Each test makes its own member, so parallel tests share nothing. Sign-in
// rate limits (3 per 10 seconds) are per client address, so each test sends its
// own address.
needsDatabase();
const randomAddress = () =>
  `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`;
test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": randomAddress() });
});

const PASSWORD = "a-long-made-up-password-for-tests";
const NEW_PASSWORD = "another-long-made-up-password";
const SIGN_IN_HEADING = "Sign in to APO App";

/** A member with an account and a password, unique to the test. */
async function makeMember() {
  const tag = randomUUID().slice(0, 8);
  const email = `signin-${tag}@example.test`;
  const { id } = await createAccount(getDb(), {
    email,
    password: PASSWORD,
    name: `Pat ${tag}`,
  });
  await getDb()
    .insert(members)
    .values({ firstName: "Pat", lastName: tag, email, accountId: id });
  return { email, id, name: `Pat ${tag}` };
}

/** Cookies for a new session, without the 5-minute cookie cache, so the database decides. */
async function freshSession(email: string) {
  const cookies = await sessionCookies(getDb(), email);
  return cookies.filter((c) => !/session_data/.test(c.name));
}

async function expectSignInScreen(page: Page) {
  await expect(
    page.getByRole("heading", { name: SIGN_IN_HEADING }),
  ).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
}

async function expectHome(page: Page) {
  await expect(page).toHaveURL(/^[^?#]*\/(\?.*)?$/);
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
}

async function signInWithForm(page: Page, email: string, password: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await click(page.getByRole("button", { name: "Sign in", exact: true }));
}

/** The link in the newest outbox row that mentions this account's id. */
async function resetLinkFor(accountId: string): Promise<string> {
  let link = "";
  await expect
    .poll(
      async () => {
        const rows = await getDb()
          .select({ payload: sql<string>`${outbox.payload}::text` })
          .from(outbox)
          .where(sql`${outbox.payload}::text ilike ${"%" + accountId + "%"}`)
          .orderBy(sql`${outbox.createdAt} desc`);
        for (const r of rows) {
          const urls =
            r.payload.replace(/\\\//g, "/").match(/https?:\/\/[^"\s\\<>]+/g) ??
            [];
          const found = urls.find((u) => /reset-password|token=/.test(u));
          if (found) {
            link = found.replace(/&amp;/g, "&");
            return true;
          }
        }
        return false;
      },
      { message: `a reset link queued in the outbox for account ${accountId}` },
    )
    .toBe(true);
  return link;
}

/** Where the link goes on the e2e server, whatever address the email was built with. */
const local = (link: string) => {
  const u = new URL(link);
  return u.pathname + u.search;
};

async function requestReset(page: Page, email: string) {
  await page.goto("/forgot-password");
  await page.getByLabel("Email").fill(email);
  await click(page.getByRole("button", { name: "Email me a link" }));
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
}

// --- sign-in screen ---------------------------------------------------------

test("Confirm anyone not signed in who opens / sees the sign-in screen with email, password, Forgot password?, About and Privacy notice, and nothing else", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await expect(page).toHaveURL(/^[^?#]*\/$/);
  await expectSignInScreen(page);
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Forgot password?" }),
  ).toHaveAttribute("href", /\/forgot-password/);
  await expect(
    page.getByRole("link", { name: "About", exact: true }),
  ).toHaveAttribute("href", "/about");
  await expect(
    page.getByRole("link", { name: "Privacy notice" }),
  ).toHaveAttribute("href", "/privacy");

  // No explanation of HQ: every line of text is one of the screen's own.
  // On a computer the heading is on two lines: "Sign in to" over the app's name.
  const headingLines = (await page.getByRole("heading").first().innerText())
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  expect(headingLines.join(" ")).toBe(SIGN_IN_HEADING);
  const allowed = new Set([
    SIGN_IN_HEADING,
    ...headingLines,
    "Email",
    "Password",
    "Forgot password?",
    "Sign in",
    "or",
    "Sign in with Google",
    "About",
    "Privacy notice",
  ]);
  const lines = (await page.locator("body").innerText())
    .split(/\n|·|•|\|/)
    .map((l) => l.trim())
    .filter((l) => l && !/^[·•|]$/.test(l));
  expect(
    lines.filter((l) => !allowed.has(l)),
    "text beyond the sign-in screen's own",
  ).toEqual([]);
  await shot(page, testInfo, "sign-in-screen");
});

test("Confirm the sign-in page and an ended session open when the page to go back to isn't an address", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const m = await makeMember();

  // The ended session first, so the sign-in below is from the first address.
  for (const address of ["/session-ended?next=//&opened=1", "/?next=//"]) {
    const response = await page.goto(address);
    expect(response?.status(), address).toBeLessThan(400);
    await expectSignInScreen(page);
    await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
    expect(errors, address).toEqual([]);
  }
  await shot(page, testInfo, "sign-in-with-no-page-to-go-back-to");

  await signInWithForm(page, m.email, PASSWORD);
  await expectHome(page);
  expect(errors).toEqual([]);
});

// "Static, no database connection": checked in the build output, as 54 does.
test("Confirm the sign-in screen is served as a static page that opens no database connection", async ({
  request,
}) => {
  const file = path.join(process.cwd(), ".next", "prerender-manifest.json");
  expect(existsSync(file), "run the build first").toBe(true);
  const manifest = JSON.parse(readFileSync(file, "utf8")) as {
    routes: Record<string, unknown>;
  };
  // The proxy rewrites `/` to /sign-in, so /sign-in must be prerendered.
  expect(Object.keys(manifest.routes)).toContain("/sign-in");
  // Cache headers are checked on /sign-in itself (as 54 does): on a rewritten
  // response they're the proxy's business, not the page's.
  const direct = await request.get("/sign-in");
  expect(direct.status()).toBe(200);
  expect(direct.headers()["x-nextjs-cache"] ?? "HIT").not.toBe("MISS");
  expect(direct.headers()["cache-control"] ?? "").not.toContain("no-store");
  const res = await request.get("/");
  expect(res.status()).toBe(200);
  expect(await res.text()).toContain(SIGN_IN_HEADING);
});

// A request can't show from outside whether a query ran, so this reads the
// proxy, which is where the choice is made (Better Auth's cookie check).
test("Confirm which screen / shows is decided in the proxy from the session cookie alone, with no database query", async () => {
  const src = readFileSync(path.join(process.cwd(), "proxy.ts"), "utf8");
  expect(src).toMatch(
    /getSessionCookie[^;]*from\s+["']better-auth\/cookies["']/,
  );
  expect(src).toMatch(/pathname\s*===\s*["']\/["']\s*&&\s*!getSessionCookie\(/);
  expect(src).not.toMatch(
    /getDb|server\/db|drizzle|getSession\(|auth\.api|server\/auth/,
  );
});

test("Confirm a signed-in member who opens / sees their home page and the address stays /", async ({
  context,
  page,
}, testInfo) => {
  const m = await makeMember();
  await signIn(context, m.email);
  await page.goto("/");
  await expectHome(page);
  await expect(
    page.getByRole("heading", { name: SIGN_IN_HEADING }),
  ).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Privacy notice" })).toHaveCount(
    0,
  );
  await shot(page, testInfo, "home-at-root");
});

test("Confirm a session signed out elsewhere or a cookie that isn't valid shows the sign-in screen at /, with no redirect loop", async ({
  context,
  page,
}) => {
  const m = await makeMember();
  const cookies = await freshSession(m.email);

  // Signed out elsewhere: the session row is gone.
  await context.addCookies(cookies);
  await getDb().delete(sessions).where(eq(sessions.userId, m.id));
  const res = await page.goto("/");
  expect(res?.status()).toBe(200);
  await expect(page).toHaveURL(/^[^?#]*\/$/);
  await expectSignInScreen(page);
  await page.reload();
  await expectSignInScreen(page);

  // Expired: the session row is there but its time has passed.
  await context.clearCookies();
  await context.addCookies(await freshSession(m.email));
  await getDb()
    .update(sessions)
    .set({ expiresAt: new Date(Date.now() - 60_000) })
    .where(eq(sessions.userId, m.id));
  const resExpired = await page.goto("/");
  expect(resExpired?.status()).toBe(200);
  await expect(page).toHaveURL(/^[^?#]*\/$/);
  await expectSignInScreen(page);

  // A cookie that isn't a session at all.
  await context.clearCookies();
  await context.addCookies(
    cookies.map((c) => ({ ...c, value: "not-a-real-session" })),
  );
  const res2 = await page.goto("/");
  expect(res2?.status()).toBe(200);
  await expect(page).toHaveURL(/^[^?#]*\/$/);
  await expectSignInScreen(page);

  // A page behind sign-in also ends at the sign-in screen, not in circles.
  await page.goto("/events");
  await expect(page).toHaveURL(/^[^?#]*\/(\?.*)?$/);
  await expectSignInScreen(page);
});

test("Confirm signing in with the right email and password shows the home page at /", async ({
  page,
}, testInfo) => {
  const m = await makeMember();
  await page.goto("/");
  await signInWithForm(page, m.email, PASSWORD);
  await expectHome(page);
  await shot(page, testInfo, "signed-in");
});

test("Confirm a wrong password shows one message that doesn't say whether the email has an account, and keeps the email typed", async ({
  page,
}, testInfo) => {
  const m = await makeMember();
  await page.goto("/");
  await signInWithForm(page, m.email, "not-the-password");
  const message = page.getByText("Incorrect email or password.");
  await expect(message).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(m.email);
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
  await shot(page, testInfo, "wrong-password");

  // An email with no account gets the very same message.
  await page.goto("/");
  await signInWithForm(page, `nobody-${m.id}@example.test`, "not-the-password");
  await expect(page.getByText("Incorrect email or password.")).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(
    `nobody-${m.id}@example.test`,
  );
});

test("Confirm a sign-in the app answered but couldn't finish says to try again, one with no answer says to check the connection, and both keep the email typed", async ({
  page,
}, testInfo) => {
  const m = await makeMember();
  const send = "**/api/auth/sign-in/email";
  await page.goto("/");

  await page.route(send, (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ message: "Internal Server Error" }),
    }),
  );
  await signInWithForm(page, m.email, PASSWORD);
  await expect(
    page.getByText("Couldn't sign in. Try again.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Incorrect email or password.")).toHaveCount(0);
  await expect(page.getByLabel("Email")).toHaveValue(m.email);
  await shot(page, testInfo, "sign-in-failed");

  await page.unroute(send);
  await page.route(send, (route) => route.abort());
  await signInWithForm(page, m.email, PASSWORD);
  await expect(
    page.getByText("Couldn't sign in. Check your connection and try again.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(m.email);
});

// --- forgot and reset -------------------------------------------------------

// A service worker would serve scripts without the page asking the network, so
// they couldn't be held back.
test.describe("on a slow connection", () => {
  test.use({ serviceWorkers: "block" });

  test("Confirm an email and password typed before the page's scripts load are still there once they run, and Sign in takes the member home", async ({
    page,
  }, testInfo) => {
    const member = await makeMember();
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let held = 0;
    await page.route("**/_next/static/**/*.js*", async (route) => {
      held += 1;
      await released;
      await route.continue();
    });
    await page.goto("/", { waitUntil: "commit" });
    const email = page.getByLabel("Email");
    const password = page.getByLabel("Password", { exact: true });
    await expect(email).toBeVisible();
    await expect.poll(() => held, "scripts are held back").toBeGreaterThan(0);

    // The sign-in form clears this when it starts, which is the sign that its
    // scripts are running. Set by hand first, to see that happen.
    const marker = () =>
      page.evaluate((key) => sessionStorage.getItem(key), POPUPS_SHOWN_KEY);
    await page.evaluate(
      (key) => sessionStorage.setItem(key, "not started"),
      POPUPS_SHOWN_KEY,
    );
    await email.fill(member.email);
    await password.fill(PASSWORD);
    expect(await marker(), "the scripts haven't run yet").toBe("not started");

    release();
    await expect.poll(marker, "the sign-in form has started").toBeNull();
    // Whatever the form changes as it starts is on screen two frames later.
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    await expect(email).toHaveValue(member.email);
    await expect(password).toHaveValue(PASSWORD);
    await shot(page, testInfo, "typed-before-scripts-loaded");

    await click(page.getByRole("button", { name: "Sign in", exact: true }));
    await expectHome(page);
  });
});

test(
  "Confirm forgot password queues a reset email through the outbox and shows the same confirmation whether or not the address has an account",
  { tag: NEEDS_EMAIL },
  async ({ page }, testInfo) => {
    const m = await makeMember();
    const stranger = `nobody-${m.id}@example.test`;

    await page.goto("/");
    await click(page.getByRole("link", { name: "Forgot password?" }));
    await expect(page).toHaveURL(/\/forgot-password/);
    await expect(
      page.getByRole("heading", { name: "Reset your password" }),
    ).toBeVisible();
    await page.getByLabel("Email").fill(m.email);
    await click(page.getByRole("button", { name: "Email me a link" }));
    await expect(
      page.getByRole("heading", { name: "Check your email" }),
    ).toBeVisible();
    await expect(
      page.getByText(
        /has an APO App account, a link to set a new password is on its way\. It works for 1 hour from when you asked\./,
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Back to sign in" }),
    ).toBeVisible();
    await shot(page, testInfo, "forgot-sent");
    await resetLinkFor(m.id);

    // A margin for clock differences; rows of real accounts are told apart below.
    const since = new Date(Date.now() - 60_000).toISOString();
    await requestReset(page, stranger);
    await expect(
      page.getByText(
        /has an APO App account, a link to set a new password is on its way\. It works for 1 hour from when you asked\./,
      ),
    ).toBeVisible();
    // Other tests queue reset emails at the same time, but only for real
    // accounts: a row naming an account that doesn't exist came from the stranger.
    const orphans = await getDb()
      .select({ id: outbox.id })
      .from(outbox)
      .where(
        sql`${outbox.kind} = 'password-reset-email'
        and ${outbox.createdAt} >= ${since}::timestamptz
        and not exists (select 1 from ${accounts} a where a.id = ${outbox.payload}->>'accountId')`,
      );
    expect(
      orphans,
      "nothing is queued for an address with no account",
    ).toHaveLength(0);
  },
);

test(
  "Confirm a reset link lets the member set a new password once, then stops working",
  { tag: NEEDS_EMAIL },
  async ({ page }, testInfo) => {
    const m = await makeMember();
    await requestReset(page, m.email);
    const link = local(await resetLinkFor(m.id));

    await page.goto(link);
    await expect(
      page.getByRole("heading", { name: "Set a new password" }),
    ).toBeVisible();
    await page.getByLabel("New password", { exact: true }).fill("short");
    await page.getByLabel("Confirm new password").fill("short");
    await click(page.getByRole("button", { name: "Set password" }));
    await expect(page.getByText("Use at least 8 characters.")).toBeVisible();
    const tooLong = "x".repeat(129);
    await page.getByLabel("New password", { exact: true }).fill(tooLong);
    await page.getByLabel("Confirm new password").fill(tooLong);
    await click(page.getByRole("button", { name: "Set password" }));
    await expect(
      page.getByText("Keep the password to 128 characters or fewer."),
    ).toBeVisible();
    await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await page
      .getByLabel("Confirm new password")
      .fill("something-else-entirely");
    await click(page.getByRole("button", { name: "Set password" }));
    await expect(
      page.getByText("The two passwords don't match."),
    ).toBeVisible();
    await shot(page, testInfo, "reset-errors");

    await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    await click(page.getByRole("button", { name: "Set password" }));
    await expect(
      page.getByText("Your password is set. Sign in with it now."),
    ).toBeVisible();
    await expectSignInScreen(page);

    // The new password works, the old one doesn't.
    await signInWithForm(page, m.email, PASSWORD);
    await expect(page.getByText("Incorrect email or password.")).toBeVisible();
    await signInWithForm(page, m.email, NEW_PASSWORD);
    await expectHome(page);

    // The link is used up.
    await page.goto(link);
    await expect(
      page.getByRole("heading", { name: "This link has expired" }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Links to set a new password work for 1 hour, and only once.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "reset-link-used");
    await click(
      page
        .getByRole("link", { name: "Send a new link" })
        .or(page.getByRole("button", { name: "Send a new link" })),
    );
    await expect(page).toHaveURL(/\/forgot-password/);
  },
);

test(
  "Confirm a reset link that has timed out says it has expired and offers a new one",
  { tag: NEEDS_EMAIL },
  async ({ page }) => {
    const m = await makeMember();
    await requestReset(page, m.email);
    const link = local(await resetLinkFor(m.id));
    await getDb()
      .update(verifications)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(
        and(
          like(verifications.identifier, "reset-password:%"),
          eq(verifications.value, m.id),
        ),
      );

    await page.goto(link);
    await expect(
      page.getByRole("heading", { name: "This link has expired" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Set a new password" }),
    ).toHaveCount(0);
    await expect(
      page
        .getByRole("link", { name: "Send a new link" })
        .or(page.getByRole("button", { name: "Send a new link" })),
    ).toBeVisible();
  },
);

// --- change password, sign out ----------------------------------------------

test("Confirm changing the password with the right current password signs the member out of their other sessions, from a form that opens empty after Cancel", async ({
  context,
  page,
  browser,
}, testInfo) => {
  test.skip(!isPhone(page), "A member's screen; one width shows it.");
  const m = await makeMember();
  await context.addCookies(await freshSession(m.email));
  // A file's picture is one of the requests that caches the session in a cookie
  // again. The other device asks for this one's below, so it holds a cached
  // copy of its session when the password changes and must be refused all the
  // same.
  const tag = randomUUID().slice(0, 8);
  const file = await seedFile({
    name: `Agenda ${tag}`,
    addedBy: (await makeAdder({ lastName: `Adder${tag}` })).id,
    kind: "doc",
  });
  const other: BrowserContext = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    extraHTTPHeaders: { "x-forwarded-for": randomAddress() },
  });
  try {
    await other.addCookies(await freshSession(m.email));
    const otherPage = await other.newPage();
    await otherPage.goto("/");
    await expectHome(otherPage);
    // Asked for directly, so it doesn't matter which files Home lists or when
    // their rows load. This request shares the browser's cookies, both ways.
    const picture = await other.request.get(
      `/api/shared-files/picture?id=${file.id}&size=thumbnail`,
    );
    expect(picture.status(), "the file's picture").toBe(200);
    expect(
      (await other.cookies()).map((c) => c.name),
      "the other device holds a cached session",
    ).toContainEqual(expect.stringContaining("session_data"));

    await page.goto("/settings/account");
    await click(page.getByRole("link", { name: /^Password/ }));
    await expect(page).toHaveURL(/\/settings\/account\/password/);
    await expect(
      page.getByRole("heading", { name: "Change password" }),
    ).toBeVisible();
    await expect(
      page.getByText("Changing it signs you out on your other devices."),
    ).toBeVisible();

    // Typed and cancelled, nothing asks, and its link opens it empty again.
    const fields = [
      page.getByLabel("Current password"),
      page.getByLabel("New password", { exact: true }),
      page.getByLabel("Confirm new password"),
    ];
    for (const field of fields) await field.fill("made-up-and-left-1");
    expect(await asksBeforeLeaving(page)).toBe(false);
    await click(
      page
        .getByRole("link", { name: "Cancel", exact: true })
        .filter({ visible: true }),
    );
    await expect(page).toHaveURL(/\/settings\/account$/);
    await expectNoDialog(page);
    await click(page.getByRole("link", { name: /^Password/ }));
    await expect(page).toHaveURL(/\/settings\/account\/password/);
    for (const field of fields) await expect(field).toHaveValue("");
    await expectNoDialog(page);

    // Wrong current password: the message, and the field is emptied.
    await page.getByLabel("Current password").fill("not-my-password");
    await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    await click(page.getByRole("button", { name: "Change password" }));
    await expect(
      page.getByText("That's not your current password."),
    ).toBeVisible();
    await expect(page.getByLabel("Current password")).toHaveValue("");
    await shot(page, testInfo, "change-password-wrong-current");

    await page.getByLabel("Current password").fill(PASSWORD);
    await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    await click(page.getByRole("button", { name: "Change password" }));
    await expect(page).toHaveURL(/\/settings\/account$/);
    await expect(
      page.getByText(
        "Password changed. You're signed out on your other devices.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "password-changed");

    // This session stays; the other one is gone.
    await page.reload();
    await expect(page).toHaveURL(/\/settings\/account$/);
    // The other device's next file request is refused, and so is its next page.
    const refused = await other.request.get(
      `/api/shared-files/picture?id=${file.id}`,
    );
    expect(refused.status()).toBe(401);
    await otherPage.goto("/");
    await expectSignInScreen(otherPage);
    expect(
      await getDb()
        .select({ id: sessions.id })
        .from(sessions)
        .where(eq(sessions.userId, m.id)),
      "only this device's session is left",
    ).toHaveLength(1);
  } finally {
    await other.close();
    await getDb().delete(sharedFiles).where(eq(sharedFiles.id, file.id));
  }
});

test("Confirm with the day's password changes used up, Change password says to try again tomorrow and stays open", async ({
  context,
  page,
}, testInfo) => {
  const m = await makeMember();
  await getDb()
    .insert(rateLimits)
    .values({
      id: randomUUID(),
      key: `password-change-today|${m.id}`,
      count: 10,
      lastRequest: Date.now(),
    });
  await context.addCookies(await freshSession(m.email));
  await page.goto("/settings/account/password");

  await page.getByLabel("Current password").fill(PASSWORD);
  await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
  await click(page.getByRole("button", { name: "Change password" }));

  await expect(
    page.getByText(
      "You've reached today's limit for changing your password. Try again tomorrow.",
    ),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/account\/password$/);
  await expect(
    page.getByRole("heading", { name: "Change password" }),
  ).toBeVisible();
  await shot(page, testInfo, "change-password-too-many-today");
});

test("Confirm after signing out Forgot password opens empty, though Settings' link had filled it in before", async ({
  context,
  page,
}, testInfo) => {
  const m = await makeMember();
  await context.addCookies(await freshSession(m.email));
  await page.goto("/settings/account/password");
  await click(page.getByRole("link", { name: "Forgot password?" }));
  await expect(page.getByLabel("Email")).toHaveValue(m.email);

  await page.goto("/");
  await expectHome(page);
  await signOut(page, "the account menu", "Pat");
  expect(
    await page.evaluate(
      (keys) => keys.map((key) => sessionStorage.getItem(key)),
      [FORGOT_EMAIL_KEY, RESET_REQUIRED_EMAIL_KEY],
    ),
  ).toEqual([null, null]);
  await click(page.getByRole("link", { name: "Forgot password?" }));
  await expect(page).toHaveURL(/\/forgot-password/);
  await expect(page.getByLabel("Email")).toHaveValue("");
  await shot(page, testInfo, "forgot-password-after-signing-out");
});

test(
  "Confirm Forgot password keeps the filled-in email when sending fails",
  { tag: NEEDS_EMAIL },
  async ({ context, page }) => {
    const m = await makeMember();
    await context.addCookies(await freshSession(m.email));
    await page.goto("/settings/account/password");
    await click(page.getByRole("link", { name: "Forgot password?" }));
    await expect(page.getByLabel("Email")).toHaveValue(m.email);

    const send = "**/api/auth/request-password-reset";
    await page.route(send, (route) => route.abort());
    await click(page.getByRole("button", { name: "Email me a link" }));
    await expect(page.getByText(/Couldn.t send the link/)).toBeVisible();
    await expect(page.getByLabel("Email")).toHaveValue(m.email);

    await page.unroute(send);
    await click(page.getByRole("button", { name: "Email me a link" }));
    await expect(
      page.getByRole("heading", { name: "Check your email" }),
    ).toBeVisible();
    await resetLinkFor(m.id);
  },
);

test("Confirm signing out ends the session and pages behind sign-in send the member to the sign-in screen at /", async ({
  context,
  page,
}, testInfo) => {
  const m = await makeMember();
  const cookies = await freshSession(m.email);
  await context.addCookies(cookies);
  await page.goto("/");
  await expectHome(page);

  await click(control(page, /Pat/).first());
  await click(page.getByRole("menuitem", { name: "Sign out" }));
  await expect(
    page.getByRole("heading", { name: SIGN_IN_HEADING }),
  ).toBeVisible();
  await expect(page).toHaveURL(/^[^?#]*\/(\?.*)?$/);
  await shot(page, testInfo, "signed-out");

  await page.goto("/events");
  await expect(page).toHaveURL(/^[^?#]*\/(\?.*)?$/);
  await expectSignInScreen(page);

  // The old cookie no longer works: the session ended, not just the cookie.
  await context.addCookies(cookies);
  await page.goto("/");
  await expectSignInScreen(page);
  expect(
    await getDb()
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, m.id)),
  ).toHaveLength(0);
});
