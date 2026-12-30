import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { symmetricDecrypt } from "better-auth/crypto";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { baseURL } from "../support/ports";
import { expect, test } from "../support/test";
import { connect, connectionRows, fakeGet } from "./calendar-helpers";
import {
  ACCOUNT,
  PASSWORD,
  button,
  click,
  connectGoogle,
  connectRecords,
  expectHome,
  expectSignInScreen,
  googleBox,
  googleRows,
  linkGoogle,
  makeMember,
  recordsFor,
  startConnecting,
  strangerAddress,
  throughGoogle,
} from "./google-sign-in-helpers";
import { needsDatabase, shot } from "./shell-helpers";

// Sign in with Google, connected from Settings > Account, the screens. The
// server side is in google-sign-in.test.ts and the switch-off pages in
// google-sign-in.switches-off.spec.ts. Google is the fake in
// fake-google-server.ts (port 3103); the Google account that signs in is the
// address typed on its screen, and it must be the member's HQ sign-in email.
// Google sign-in and the member's Google Calendar are separate connections
// (Better Auth providers "google" and "google-calendar").
//
// Assumed markup:
// - Settings > Account has a box (a region) named "Sign in with Google", below
//   "Email and password". Not connected: the text "Not connected" and a button
//   "Continue with Google", which goes straight to Google's screen, showing
//   "Connecting…" until it opens. Connected: the Google address, the text
//   "Connected Mon, Mar 15" (weekday, month, day) and a button "Disconnect…" whose
//   confirmation is a dialog named "Disconnect Google sign-in?" with buttons
//   "Disconnect" and "Cancel". Connected with no password: no Disconnect
//   button, and a "Set a password" link to the Change password page.
// - Coming back from Google: a "Connected." toast, or a flash with the wording
//   below.
// - The sign-in page has a button or link "Sign in with Google" after the
//   "Sign in" button and a divider "or".
// - Better Auth is the connection's own, so tokens are in its `account` table
//   as provider "google" (encrypted with BETTER_AUTH_SECRET).
//
// Each test makes its own member, so parallel tests share nothing. Sign-in
// rate limits are per client address, so each test sends its own address.
needsDatabase();

const randomAddress = () =>
  `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`;
test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": randomAddress() });
});

const SCOPES = ["email", "openid", "profile"];

const withGoogleButton = (page: Page) => button(page, "Sign in with Google");

/** A link opened inside Instagram: its browser names the app. */
const IN_APP =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 360.0.0.0";
/** The start of both lines about it. */
const MAY_NOT_WORK = "Google may not work inside this app.";
const top = async (l: Locator) => (await l.boundingBox())!.y;

const GOOGLE_SCREEN = /\/o\/oauth2\/v2\/auth/;

test("Confirm Continue with Google opens Google's screen with no dialog or password, and connecting shows on the account, emails the member and is in the audit log", async ({
  page,
  context,
}, info) => {
  const m = await makeMember({ password: true });
  await signIn(context, m.email);

  await page.goto(ACCOUNT);
  const box = googleBox(page);
  await expect(box).toBeVisible();
  // Below the email and password box.
  const yOf = async (name: string) =>
    (await page.getByRole("heading", { name }).boundingBox())!.y;
  expect(await yOf("Sign in with Google")).toBeGreaterThan(
    await yOf("Email and password"),
  );
  await expect(box.getByText("Not connected")).toBeVisible();
  await expect(
    box.getByText(
      "Connect your Google account to sign in with it instead of your password.",
    ),
  ).toBeVisible();
  await expect(button(box, "Disconnect…")).toHaveCount(0);
  // An ordinary browser is told nothing about apps.
  await expect(page.getByText(MAY_NOT_WORK)).toHaveCount(0);
  await shot(page, info, "google-not-connected");

  await startConnecting(page);
  await expect(page).toHaveURL(GOOGLE_SCREEN);
  await throughGoogle(page, m.address);

  await expect(page).toHaveURL(new RegExp(ACCOUNT));
  await expect(page.getByText("Connected.", { exact: true })).toBeVisible();
  await expect(box.getByText(m.address)).toBeVisible();
  await expect(box.getByText(/^Connected \w{3}, \w{3} \d{1,2}$/)).toBeVisible();
  await expect(button(box, "Disconnect…")).toBeVisible();
  await expect(button(box, "Continue with Google")).toHaveCount(0);
  await shot(page, info, "google-connected");

  // Kept by Better Auth, and still there after a reload.
  expect(await googleRows(m.userId)).toHaveLength(1);
  expect(await connectRecords(m)).toEqual({
    audit: ["Connected Google sign-in"],
    emails: 1,
  });
  await page.reload();
  await expect(box.getByText(m.address)).toBeVisible();
});

test("Confirm Try again after Google failed opens Google's screen again with no password asked for", async ({
  page,
  context,
}, info) => {
  const m = await makeMember({ password: true });
  await signIn(context, m.email);
  await page.goto(`${ACCOUNT}?error=unable_to_link_account`);
  await expect(
    page.getByText("Couldn't connect to Google. Try again."),
  ).toBeVisible();
  await shot(page, info, "google-try-again");
  await click(page.getByRole("button", { name: "Try again" }));
  await expect(page).toHaveURL(GOOGLE_SCREEN);
  await throughGoogle(page, m.address);
  await expect(page.getByText("Connected.", { exact: true })).toBeVisible();
  expect(await googleRows(m.userId)).toHaveLength(1);
});

test.describe("when connecting can't start", () => {
  // The press is held back and dropped at the network, which a service worker
  // would hide.
  test.use({ serviceWorkers: "block" });

  test("Confirm Continue with Google shows Connecting…, and with the connection lost says to check it and can be pressed again", async ({
    page,
    context,
  }, info) => {
    const m = await makeMember({ password: true });
    await signIn(context, m.email);
    await page.goto(ACCOUNT);
    let drop = () => {};
    const dropped = new Promise<void>((resolve) => (drop = resolve));
    await page.route(`**${ACCOUNT}`, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await dropped;
      await route.abort();
    });

    const box = googleBox(page);
    await startConnecting(page);
    await expect(button(box, "Connecting…")).toBeVisible();
    drop();

    await expect(
      page.getByText(
        "Couldn't connect Google sign-in. Check your connection and try again.",
      ),
    ).toBeVisible();
    await shot(page, info, "google-connect-offline");
    await expect(button(box, "Continue with Google")).toBeEnabled();
    expect(await googleRows(m.userId)).toHaveLength(0);
  });
});

test("Confirm HQ asks Google only for openid, email and profile", async ({
  page,
  context,
}) => {
  const m = await makeMember({ password: true });
  await signIn(context, m.email);
  await connectGoogle(page, m.address);

  const asked = await fakeGet<string[]>("/__fake/auth-requests", m.address);
  expect(asked).toHaveLength(1);
  const scopes = (new URLSearchParams(asked[0]).get("scope") ?? "")
    .split(/[ ,]+/)
    .filter(Boolean);
  expect(scopes.sort()).toEqual(SCOPES);
});

test("Confirm cancelling on Google's screen connects nothing and says so", async ({
  page,
  context,
}, info) => {
  const m = await makeMember({ password: true });
  await signIn(context, m.email);
  await page.goto(ACCOUNT);
  await startConnecting(page);
  await throughGoogle(page, m.address, "Cancel");

  await expect(page).toHaveURL(new RegExp(ACCOUNT));
  await expect(
    page.getByText("Google wasn't connected. Connect it when you're ready."),
  ).toBeVisible();
  await expect(googleBox(page).getByText("Not connected")).toBeVisible();
  await shot(page, info, "google-cancelled");
  expect(await googleRows(m.userId)).toHaveLength(0);
});

test("Confirm connecting a Google account with a different address connects nothing and says which address to use", async ({
  page,
  context,
}, info) => {
  const m = await makeMember({ password: true });
  const other = `sam-${randomUUID().slice(0, 8)}@example.com`;
  await signIn(context, m.email);
  await page.goto(ACCOUNT);
  await startConnecting(page);
  await throughGoogle(page, other);

  await expect(page).toHaveURL(new RegExp(ACCOUNT));
  await expect(
    page.getByText(`That Google account uses ${other}.`),
  ).toBeVisible();
  await expect(
    page.getByText(
      `Choose the Google account for ${m.email}, or change your email to ${other} first.`,
    ),
  ).toBeVisible();
  await expect(googleBox(page).getByText("Not connected")).toBeVisible();
  await shot(page, info, "google-different-address");
  expect(await googleRows(m.userId)).toHaveLength(0);
  expect(await connectRecords(m)).toEqual({ audit: [], emails: 0 });
  // Nothing was made for the other address either.
  expect(await recordsFor(other)).toEqual({ accounts: 0, members: 0 });
});

test("Confirm the sign-in page offers Sign in with Google below Sign in and an or divider", async ({
  page,
}, info) => {
  await page.goto("/");
  await expectSignInScreen(page);
  const google = withGoogleButton(page);
  await expect(google).toBeVisible();
  const y = async (l: Locator) => (await l.boundingBox())!.y;
  const signInButton = page.getByRole("button", {
    name: "Sign in",
    exact: true,
  });
  const or = page.getByText("or", { exact: true });
  await expect(or).toBeVisible();
  expect(await y(or)).toBeGreaterThan(await y(signInButton));
  expect(await y(google)).toBeGreaterThan(await y(or));
  await expect(page.getByText(MAY_NOT_WORK)).toHaveCount(0);
  await shot(page, info, "sign-in-with-google-button");
});

test.describe("inside another app", () => {
  test.use({ userAgent: IN_APP });

  test("Confirm a browser inside another app is told Google may not work there, above the Google buttons on Settings, Account and the sign-in page, and they still work", async ({
    page,
    context,
  }, info) => {
    const m = await makeMember({ password: true });
    await signIn(context, m.email);

    await page.goto(ACCOUNT);
    const box = googleBox(page);
    const connectHint = box.getByText(
      `${MAY_NOT_WORK} Open HQ in Safari or Chrome to connect it.`,
    );
    const connectButton = button(box, "Continue with Google");
    await expect(connectHint).toBeVisible();
    expect(await top(connectHint)).toBeLessThan(await top(connectButton));
    await shot(page, info, "in-app-settings-account");
    await startConnecting(page);
    await throughGoogle(page, m.address);
    await expect(page.getByText("Connected.", { exact: true })).toBeVisible();

    await context.clearCookies();
    await page.goto("/");
    await expectSignInScreen(page);
    const signInHint = page.getByText(
      `${MAY_NOT_WORK} Open HQ in Safari or Chrome, or use your password.`,
    );
    const google = withGoogleButton(page);
    await expect(signInHint).toBeVisible();
    expect(await top(signInHint)).toBeGreaterThan(
      await top(page.getByText("or", { exact: true })),
    );
    expect(await top(signInHint)).toBeLessThan(await top(google));
    await shot(page, info, "in-app-sign-in");
    await click(google);
    await throughGoogle(page, m.address);
    await expectHome(page);
  });
});

test("Confirm a member with Google connected chooses Sign in with Google on the sign-in page and is signed in", async ({
  page,
  context,
}, info) => {
  const m = await makeMember({ password: true });
  await signIn(context, m.email);
  await connectGoogle(page, m.address);

  // A new visit, signed out.
  await context.clearCookies();
  await page.goto("/");
  await expectSignInScreen(page);
  await click(withGoogleButton(page));
  await throughGoogle(page, m.address);

  await expectHome(page);
  await expect(
    page.getByRole("heading", { name: "Sign in to APO App" }),
  ).toHaveCount(0);
  await shot(page, info, "signed-in-with-google");
  // The session is theirs: Settings opens for them.
  await page.goto(ACCOUNT);
  await expect(googleBox(page).getByText(m.address)).toBeVisible();
});

test("Confirm a Google account not connected to any HQ account is refused and creates no account", async ({
  page,
}, info) => {
  const address = strangerAddress();
  await page.goto("/");
  await click(withGoogleButton(page));
  await throughGoogle(page, address);

  await expectSignInScreen(page);
  await expect(
    page.getByText("Couldn't sign in with Google.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Use your email and password, then connect Google in Settings. If you don't have a password, Forgot password sets one.",
    ),
  ).toBeVisible();
  await shot(page, info, "google-refused");
  // Not signed in: a page behind sign-in sends them back.
  await page.goto("/events");
  await expectSignInScreen(page);
  expect(await recordsFor(address)).toEqual({ accounts: 0, members: 0 });
});

test("Confirm a Google account with a member's address, but not connected from their account page, is refused", async ({
  page,
}, info) => {
  const m = await makeMember({ password: true });
  await page.goto("/");
  await click(withGoogleButton(page));
  await throughGoogle(page, m.address);

  await expectSignInScreen(page);
  await shot(page, info, "google-not-connected-refused");
  await page.goto("/events");
  await expectSignInScreen(page);
  // Nothing was connected or made by trying.
  expect(await googleRows(m.userId)).toHaveLength(0);
  expect(await recordsFor(m.address)).toEqual({ accounts: 1, members: 1 });
});

test("Confirm disconnecting Google with a password set asks first, and then Google sign-in stops working", async ({
  page,
  context,
}, info) => {
  const m = await makeMember({ password: true });
  await signIn(context, m.email);
  await connectGoogle(page, m.address);

  // Cancelling leaves it connected.
  await click(button(googleBox(page), "Disconnect…"));
  const confirm = page.getByRole("dialog", {
    name: "Disconnect Google sign-in?",
  });
  await expect(confirm).toContainText(
    "You'll sign in with your email and password.",
  );
  await expect(confirm).not.toContainText("Google Calendar stays connected.");
  await shot(page, info, "disconnect-confirmation");
  await click(confirm.getByRole("button", { name: "Cancel" }));
  await expect(confirm).toHaveCount(0);
  expect(await googleRows(m.userId)).toHaveLength(1);

  await click(button(googleBox(page), "Disconnect…"));
  await click(
    page
      .getByRole("dialog", { name: "Disconnect Google sign-in?" })
      .getByRole("button", { name: "Disconnect", exact: true }),
  );
  await expect(page.getByText("Disconnected.", { exact: true })).toBeVisible();
  await expect(googleBox(page).getByText("Not connected")).toBeVisible();
  await expect(button(googleBox(page), "Continue with Google")).toBeVisible();
  await shot(page, info, "google-disconnected");
  expect(await googleRows(m.userId)).toHaveLength(0);

  // Google no longer signs them in...
  await context.clearCookies();
  await page.goto("/");
  await click(withGoogleButton(page));
  await throughGoogle(page, m.address);
  await expectSignInScreen(page);
  await page.goto("/events");
  await expectSignInScreen(page);

  // ...and their password still does.
  await page.goto("/");
  await page.getByLabel("Email").fill(m.email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await click(page.getByRole("button", { name: "Sign in", exact: true }));
  await expectHome(page);
});

test("Confirm a member who connected Google and has no password can't disconnect it and is offered Set a password", async ({
  page,
  context,
}, info) => {
  const m = await makeMember({ password: false });
  await linkGoogle(m.userId);
  await signIn(context, m.email);
  await page.goto(ACCOUNT);

  const box = googleBox(page);
  await expect(box.getByText(m.address)).toBeVisible();
  await expect(box).toContainText(
    "Set a password before you disconnect it, so you can still sign in.",
  );
  await expect(button(box, "Disconnect…")).toHaveCount(0);
  const setPassword = box.getByRole("link", { name: "Set a password" });
  await expect(setPassword).toHaveAttribute(
    "href",
    /\/settings\/account\/password/,
  );
  await shot(page, info, "google-no-password");
  await click(setPassword);
  await expect(page).toHaveURL(/\/settings\/account\/password/);
  await expect(page.getByLabel("Current password")).toHaveCount(0);
  await expect(
    page.getByText(
      "Then you can sign in with your email and this password, as well as with Google.",
    ),
  ).toBeVisible();
  expect(await googleRows(m.userId)).toHaveLength(1);
});

test("Confirm a member with no password and no Google is offered Set a password and no way to connect yet", async ({
  page,
  context,
}, info) => {
  const m = await makeMember({ password: false });
  await signIn(context, m.email);
  await page.goto(ACCOUNT);
  const box = googleBox(page);
  await expect(
    box.getByText("Set a password first. Then you can connect Google."),
  ).toBeVisible();
  await expect(button(box, "Continue with Google")).toHaveCount(0);
  await shot(page, info, "google-set-password-first");
  await click(box.getByRole("link", { name: "Set a password" }));
  await expect(page).toHaveURL(/\/settings\/account\/password/);
  await expect(
    page.getByText("Then you can sign in with your email and this password.", {
      exact: true,
    }),
  ).toBeVisible();
});

// Set a new password names what a new password disconnects, by which of Google
// sign-in and Google Calendar are switched on.
const NEW_PASSWORD_LINES = {
  both: "A new password disconnects Google sign-in and Google Calendar, if you use them. You can connect them again afterwards, in Settings.",
  signIn:
    "If you sign in with Google, a new password disconnects it. You can connect it again afterwards, in Settings, under Account.",
  calendar:
    "A new password disconnects Google Calendar, if you connected it. You can connect it again afterwards, in Settings, under Google Calendar.",
};

test("Confirm the page to set a new password says a new password disconnects Google, after the officer's line when there is one", async ({
  page,
}, info) => {
  const line = !switchOn("calendar-reading")
    ? NEW_PASSWORD_LINES.signIn
    : switchOn("google-sign-in")
      ? NEW_PASSWORD_LINES.both
      : NEW_PASSWORD_LINES.calendar;
  await page.goto("/reset-password?token=made-up");
  await expect(page.getByText(line)).toBeVisible();

  await page.goto("/reset-password?reset=officer&token=made-up");
  const officers = page.getByText(
    "An officer reset your password, so set a new one to sign in.",
  );
  await expect(officers).toBeVisible();
  await expect(page.getByText(line)).toBeVisible();
  expect(await top(page.getByText(line))).toBeGreaterThan(await top(officers));
  await shot(page, info, "new-password-google-line");
});

test.describe("with only one of Google sign-in and Google Calendar on", () => {
  // The page asks HQ which are on; the answer is stood in for at the network,
  // which a service worker would hide.
  test.use({ serviceWorkers: "block" });

  test("Confirm the page to set a new password names only what is switched on", async ({
    page,
  }) => {
    const cases = [
      { answer: { on: false, calendar: true }, line: "calendar" },
      { answer: { on: true, calendar: false }, line: "signIn" },
    ] as const;
    for (const { answer, line } of cases) {
      await page.unrouteAll();
      await page.route("**/api/google-sign-in", (route) =>
        route.fulfill({ json: answer }),
      );
      const answered = page.waitForResponse((res) =>
        res.url().includes("/api/google-sign-in"),
      );
      await page.goto("/reset-password?token=made-up");
      await answered;
      await expect(page.getByText(NEW_PASSWORD_LINES[line])).toBeVisible();
      for (const other of Object.values(NEW_PASSWORD_LINES).filter(
        (l) => l !== NEW_PASSWORD_LINES[line],
      ))
        await expect(page.getByText(other)).toHaveCount(0);
    }
  });
});

test("Confirm the Google tokens Better Auth keeps are encrypted", async ({
  page,
  context,
}) => {
  const m = await makeMember({ password: true });
  await signIn(context, m.email);
  await connectGoogle(page, m.address);

  const [row] = await googleRows(m.userId);
  const key = process.env.BETTER_AUTH_SECRET!;
  // The fake Google's tokens read "access-<address>-<n>" and
  // "refresh-<address>": the database must not hold them as they are.
  expect(row.access_token).toBeTruthy();
  expect(row.access_token).not.toContain(`access-${m.address}`);
  expect(await symmetricDecrypt({ key, data: row.access_token! })).toContain(
    `access-${m.address}`,
  );
  if (row.refresh_token) {
    expect(row.refresh_token).not.toContain(`refresh-${m.address}`);
    expect(await symmetricDecrypt({ key, data: row.refresh_token })).toBe(
      `refresh-${m.address}`,
    );
  }
  const kept = JSON.stringify(row);
  expect(kept).not.toContain(`access-${m.address}`);
  expect(kept).not.toContain(`refresh-${m.address}`);
});

test("Confirm Google sign-in and Google Calendar are separate: disconnecting sign-in leaves the calendar connected, and the Google accounts can differ", async ({
  page,
  context,
}, info) => {
  const m = await makeMember({ password: true });
  const calendarAddress = `cal-${randomUUID().slice(0, 8)}@example.com`;
  await connect(m.userId, calendarAddress);
  await signIn(context, m.email);

  // Connecting sign-in leaves the calendar as it was.
  await connectGoogle(page, m.address);
  expect(await connectionRows(m.userId)).toBe(1);
  expect(await googleRows(m.userId)).toHaveLength(1);

  // The calendar page, there only with calendar reading on, still shows its own
  // Google account, not the sign-in one.
  const calendarPage = switchOn("calendar-reading");
  if (calendarPage) {
    await page.goto("/settings/google-calendar");
    await expect(page.getByText(calendarAddress)).toBeVisible();
    await expect(page.getByText(m.address)).toHaveCount(0);
  }

  await page.goto(ACCOUNT);
  await click(button(googleBox(page), "Disconnect…"));
  const confirm = page.getByRole("dialog", {
    name: "Disconnect Google sign-in?",
  });
  await expect(confirm).toContainText("Google Calendar stays connected.");
  await shot(page, info, "disconnect-with-calendar");
  await click(confirm.getByRole("button", { name: "Disconnect", exact: true }));
  await expect(page.getByText("Disconnected.", { exact: true })).toBeVisible();

  expect(await googleRows(m.userId)).toHaveLength(0);
  expect(await connectionRows(m.userId)).toBe(1);
  if (calendarPage) {
    await page.goto("/settings/google-calendar");
    await expect(page.getByText(calendarAddress)).toBeVisible();
    await expect(page.getByText("Google Calendar isn't connected")).toHaveCount(
      0,
    );
  }
});

test("Confirm Better Auth's Google sign-in endpoint answers when Google sign-in is on", async ({
  context,
}) => {
  const m = await makeMember({ password: true });
  await signIn(context, m.email);
  const headers = { origin: baseURL, "x-forwarded-for": randomAddress() };
  const goesToGoogle = async (
    path: string,
    body: Record<string, string>,
  ): Promise<boolean> => {
    const res = await context.request.post(`${baseURL}/api/auth${path}`, {
      headers,
      data: body,
    });
    if (res.status() !== 200) return false;
    const { url } = (await res.json()) as { url?: string };
    return Boolean(url && new URL(url).pathname === "/o/oauth2/v2/auth");
  };
  // Better Auth's own provider or its generic one: either way one answers.
  const signedIn =
    (await goesToGoogle("/sign-in/social", {
      provider: "google",
      callbackURL: "/",
    })) ||
    (await goesToGoogle("/sign-in/oauth2", {
      providerId: "google",
      callbackURL: "/",
    }));
  expect(signedIn, "a sign-in endpoint sends them to Google").toBe(true);
});
