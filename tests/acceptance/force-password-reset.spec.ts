import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { sql } from "drizzle-orm";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { test } from "./sending-account-helpers";
import { createAccount } from "../../server/accounts.ts";
import { getDb } from "../../server/db/index.ts";
import {
  members,
  outbox,
  sessions,
  signInMethods,
  accounts,
} from "../../server/db/schema.ts";
import { grantOnly, markBounced } from "./invitations-helpers";
import { grantRoster, makeMember, tag } from "./roster-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

// Forcing a member's password reset, screens: the "…" menu on a member's
// profile, the confirmation dialog and its toast (with a password, with Google
// too, and with Google only), what the member sees when they sign in with the
// old password, and the page the link opens. The action's rules (who may, the
// audit entry, the email, the sessions) are in force-password-reset.test.ts;
// what's said while HQ can or can't send email is in
// force-password-reset.alone.spec.ts; the switched-off server is in
// force-password-reset.switches-off.spec.ts.
//
// SHARED STATE: every spec runs in parallel against one seeded database, so
// each test makes its own officer and member and looks only at them.
//
// Assumed markup (the tests find things by role and visible text): on
// /members/<id> the "More actions" button opens a menu with the item "Force
// password reset…"; the confirmation is a dialog titled "Reset <full name>'s
// password?"; the member's page after signing in with the old password has the
// heading "Set a new password".

needsDatabase();
test.use({ everyTestNeedsEmail: true });

const PASSWORD = "a-long-made-up-password-for-tests";
const NEW_PASSWORD = "another-long-made-up-password";
const PERMISSION = "force-a-password-reset";

const randomAddress = () =>
  `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`;
test.beforeEach(async ({ context }) => {
  // Sign-in rate limits are per client address; each test sends its own.
  await context.setExtraHTTPHeaders({ "x-forwarded-for": randomAddress() });
});

/** An officer who may force a reset (and, with `roster`, sees full first names). */
async function makeForcer(t: string, roster = false) {
  const officer = await makeMember({ lastName: `Forcer${t}`, signIn: true });
  await grantOnly(officer.id, PERMISSION);
  if (roster) await grantRoster(officer.id);
  return officer;
}

/** A member who signs in with an email and a password. */
async function makeWithPassword(lastName: string) {
  const email = `reset-${randomUUID().slice(0, 8)}@example.test`;
  const { id: accountId } = await createAccount(getDb(), {
    email,
    password: PASSWORD,
    name: `Pat ${lastName}`,
  });
  const [m] = await getDb()
    .insert(members)
    .values({ firstName: "Pat", lastName, email, accountId })
    .returning({ id: members.id });
  return { id: m!.id, accountId, email, lastName, name: `Pat ${lastName}` };
}

/** A member whose account has no password and no Google. */
async function makeWithNothing(lastName: string) {
  const email = `none-${randomUUID().slice(0, 8)}@example.test`;
  const accountId = `user-none-${randomUUID().slice(0, 8)}`;
  await getDb()
    .insert(accounts)
    .values({ id: accountId, name: `Pat ${lastName}`, email });
  const [m] = await getDb()
    .insert(members)
    .values({ firstName: "Pat", lastName, email, accountId })
    .returning({ id: members.id });
  return { id: m!.id, accountId, email, lastName, name: `Pat ${lastName}` };
}

async function addGoogle(accountId: string) {
  await getDb()
    .insert(signInMethods)
    .values({
      id: randomUUID(),
      accountId: `google-${accountId}`,
      providerId: "google",
      userId: accountId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
}

/** A member whose only sign-in is Google: an account with no password. */
async function makeGoogleOnly(lastName: string) {
  const member = await makeWithNothing(lastName);
  await addGoogle(member.accountId);
  return member;
}

const googleCount = async (accountId: string) =>
  (
    await getDb().execute(
      sql`select count(*)::int as n from ${signInMethods} where ${signInMethods.userId} = ${accountId} and ${signInMethods.providerId} = 'google'`,
    )
  ).rows[0]!.n as number;

const profile = (id: string) => `/members/${id}`;
const moreActions = (page: Page) =>
  page.getByRole("button", { name: "More actions" });
const forceItem = (page: Page) =>
  page.getByRole("menuitem", { name: "Force password reset…" });

async function openForceDialog(page: Page) {
  await click(moreActions(page));
  await click(forceItem(page));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

const sessionCount = async (accountId: string) =>
  (
    await getDb().execute(
      sql`select count(*)::int as n from ${sessions} where ${sessions.userId} = ${accountId}`,
    )
  ).rows[0]!.n as number;

const resetRows = async (accountId: string) =>
  (
    await getDb()
      .select({ payload: sql<string>`${outbox.payload}::text` })
      .from(outbox)
      .where(sql`${outbox.payload}::text ilike ${"%" + accountId + "%"}`)
      .orderBy(sql`${outbox.createdAt} desc`)
  ).map((r) => r.payload.replace(/\\\//g, "/"));

/**
 * The toast once it's done. Which of the three it is depends on whether HQ can
 * send email, which other specs change as they run.
 */
const done = (name: string, what: "Password" | "Sign-in" = "Password") =>
  new RegExp(
    `^${what} reset\\. (${name} was emailed a link|The app will try to send ${name} a link|${name} can't sign in until the app can send email again)\\.$`,
  );

/** Better Auth's link in the newest queued reset email for this account. */
async function resetLinkFor(accountId: string): Promise<string> {
  let link = "";
  await expect
    .poll(
      async () => {
        for (const text of await resetRows(accountId)) {
          const found = (text.match(/https?:\/\/[^"\s\\<>]+/g) ?? []).find(
            (u) => /reset-password|token=/.test(u),
          );
          if (found) {
            link = found.replace(/&amp;/g, "&");
            return true;
          }
        }
        return false;
      },
      { message: `a reset link queued for account ${accountId}` },
    )
    .toBe(true);
  return link;
}

async function signInWithForm(page: Page, email: string, password: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await click(page.getByRole("button", { name: "Sign in", exact: true }));
}

test("Confirm an officer with the permission forces a reset from the More actions menu on a member's profile: the dialog names the member, Reset password shows a toast with their full name, and the member is signed out with an email queued that holds no link yet", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeForcer(t, true);
  const target = await makeWithPassword(`Okafor${t}`);
  const memberContext = await context.browser()!.newContext();
  const memberSession = await memberContext.newPage();
  await signIn(memberContext, target.email);
  expect(await sessionCount(target.accountId)).toBeGreaterThan(0);
  await memberSession.close();
  await memberContext.close();

  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  const dialog = await openForceDialog(page);
  await expect(
    dialog.getByRole("heading", { name: `Reset Pat Okafor${t}'s password?` }),
  ).toBeVisible();
  await expect(dialog).toContainText(
    "They're signed out on every device, and the app emails them a link to set a new one. Their current password stops working.",
  );
  await expect(dialog).not.toContainText("Google");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeVisible();
  await shot(page, testInfo, "force-reset-dialog");

  await click(dialog.getByRole("button", { name: "Reset password" }));
  await expect(page.getByText(done(target.name))).toBeVisible();
  await expect(dialog).toBeHidden();
  await shot(page, testInfo, "force-reset-done");

  // The member's sessions are gone and an email is waiting for them. Its link
  // is made when it goes, so none is queued.
  expect(await sessionCount(target.accountId)).toBe(0);
  const rows = await resetRows(target.accountId);
  expect(rows).toHaveLength(1);
  expect(rows[0]).not.toMatch(/https?:|token/i);
});

test("Confirm Cancel in the force reset dialog closes it and changes nothing", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeForcer(t, true);
  const target = await makeWithPassword(`Cancel${t}`);
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  const dialog = await openForceDialog(page);
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/Password reset\./)).toHaveCount(0);
  expect(await resetRows(target.accountId)).toHaveLength(0);
});

test("Confirm the member forced to reset sees Set a new password with where the link went when they sign in with the old password, can ask for the link again, goes back to sign in, and signs in with a new password set from the link", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeForcer(t, true);
  const target = await makeWithPassword(`Member${t}`);
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  const dialog = await openForceDialog(page);
  await click(dialog.getByRole("button", { name: "Reset password" }));
  await expect(page.getByText(/Password reset\./)).toBeVisible();
  await context.clearCookies();

  await page.goto("/");
  await signInWithForm(page, target.email, PASSWORD);
  await expect(
    page.getByRole("heading", { name: "Set a new password" }),
  ).toBeVisible();
  await expect(
    page.getByText("An officer reset your password. We emailed a link to"),
  ).toBeVisible();
  // The address is masked: the whole address is never on the page.
  expect(await page.locator("body").innerText()).not.toContain(target.email);
  await expect(
    page.getByRole("link", { name: "Back to sign in" }),
  ).toBeVisible();
  await shot(page, testInfo, "set-a-new-password");

  const before = (await resetRows(target.accountId)).length;
  await click(page.getByRole("button", { name: "Send the link again" }));
  await expect
    .poll(async () => (await resetRows(target.accountId)).length)
    .toBeGreaterThan(before);

  await click(page.getByRole("link", { name: "Back to sign in" }));
  await expect(
    page.getByRole("heading", { name: "Sign in to APO App" }),
  ).toBeVisible();

  // Asking again queued an ordinary link: it sets a new password, and that
  // signs in.
  const link = await resetLinkFor(target.accountId);
  const url = new URL(link);
  await page.goto(url.pathname + url.search);
  await expect(
    page.getByRole("heading", { name: "Set a new password" }),
  ).toBeVisible();
  await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
  await click(page.getByRole("button", { name: /^(Set|Save|Change)/ }));
  // Wait for the save to finish: leaving now would abort the request.
  await page.waitForURL(/password=set/);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Sign in to APO App" }),
  ).toBeVisible();
  await signInWithForm(page, target.email, NEW_PASSWORD);
  // Home renders cold after a fresh sign-in, which can take longer than the default.
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible({
    timeout: 20_000,
  });
});

test("Confirm signing in with the old password after a forced reset answers 403 PASSWORD_RESET_REQUIRED, and a wrong password still gets the ordinary answer", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeForcer(t, true);
  const target = await makeWithPassword(`Api${t}`);
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  const dialog = await openForceDialog(page);
  await click(dialog.getByRole("button", { name: "Reset password" }));
  await expect(page.getByText(/Password reset\./)).toBeVisible();

  const post = (password: string) =>
    page.request.post("/api/auth/sign-in/email", {
      // Better Auth refuses a post with no Origin before it looks at the password.
      headers: { origin: new URL(page.url()).origin },
      data: { email: target.email, password },
    });
  const old = await post(PASSWORD);
  expect(old.status()).toBe(403);
  expect((await old.json()).code).toBe("PASSWORD_RESET_REQUIRED");
  const wrong = await post("not-the-password");
  expect(wrong.status()).not.toBe(403);
  expect((await wrong.json()).code).not.toBe("PASSWORD_RESET_REQUIRED");
});

test("Confirm an officer who has the permission but not Manage the roster still sees the More actions menu and Force password reset on a member's profile", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeForcer(t, false);
  const target = await makeWithPassword(`Seen${t}`);
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  await click(moreActions(page));
  await expect(forceItem(page)).toBeVisible();
  await expect(forceItem(page)).toBeEnabled();
});

test("Confirm a member without the permission sees no More actions menu and no Force password reset on a member's profile", async ({
  context,
  page,
}) => {
  const t = tag();
  const roster = await makeMember({ lastName: `Rost${t}`, signIn: true });
  await grantRoster(roster.id);
  const target = await makeWithPassword(`Hidden${t}`);
  await signIn(context, roster.email);
  await page.goto(profile(target.id));
  await expect(page.getByRole("heading", { name: /Hidden/ })).toBeVisible();
  await expect(forceItem(page)).toHaveCount(0);
  const menu = moreActions(page);
  if (await menu.count()) {
    await click(menu);
    await expect(forceItem(page)).toHaveCount(0);
  }
});

const RESETS = [
  {
    who: "who has Google connected too",
    make: async (lastName: string) => {
      const member = await makeWithPassword(lastName);
      await addGoogle(member.accountId);
      return member;
    },
    title: (name: string) => `Reset ${name}'s password?`,
    words:
      "They're signed out on every device, and the app emails them a link to set a new one. Their current password stops working. Google sign-in is disconnected too. They can connect it again afterwards, in Settings.",
    press: "Reset password",
    what: "Password" as const,
  },
  {
    who: "who signs in with Google only",
    make: makeGoogleOnly,
    title: (name: string) => `Reset how ${name} signs in?`,
    words:
      "They're signed out on every device and Google sign-in is disconnected. The app emails them a link to set a password. They can connect Google again afterwards, in Settings.",
    press: "Reset sign-in",
    what: "Sign-in" as const,
  },
];

for (const { who, make, title, words, press, what } of RESETS) {
  test(`Confirm resetting someone ${who} says Google is disconnected, and disconnects it`, async ({
    context,
    page,
  }, testInfo) => {
    const t = tag();
    const officer = await makeForcer(t, true);
    const target = await make(`Goog${t}`);
    await signIn(context, officer.email);
    await page.goto(profile(target.id));
    const dialog = await openForceDialog(page);
    await expect(
      dialog.getByRole("heading", { name: title(target.name) }),
    ).toBeVisible();
    await expect(dialog).toContainText(words);
    await shot(page, testInfo, `force-reset-google-${what}`);

    await click(dialog.getByRole("button", { name: press }));
    await expect(page.getByText(done(target.name, what))).toBeVisible();
    await expect(dialog).toBeHidden();
    expect(await googleCount(target.accountId)).toBe(0);
  });
}

test("Confirm a member with neither a password nor Google has Force password reset disabled with Hasn't set a password yet", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeForcer(t, true);
  const target = await makeWithNothing(`Bare${t}`);
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  await click(moreActions(page));
  const item = forceItem(page);
  await expect(item).toBeDisabled();
  await expect(item).toContainText("Hasn't set a password yet");
  await shot(page, testInfo, "force-reset-nothing-set");
});

test("Confirm a disabled menu item's icon and label are faded and don't highlight on hover, while the reason under it stays at full strength", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeForcer(t, true);
  const target = await makeWithNothing(`Fade${t}`);
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  await click(moreActions(page));
  const item = forceItem(page);
  await expect(item).toBeDisabled();

  /** How strongly it shows, through everything it sits in. */
  const strength = (part: Locator) =>
    part.evaluate((el) => {
      let shown = 1;
      for (let n: Element | null = el; n; n = n.parentElement) {
        shown *= Number(getComputedStyle(n).opacity);
      }
      return shown;
    });
  const label = item.getByText("Force password reset…", { exact: true });
  const icon = item.locator("svg").first();
  const reason = item.getByText("Hasn't set a password yet", { exact: true });
  await expect.poll(() => strength(label)).toBeCloseTo(0.5);
  await expect.poll(() => strength(icon)).toBeCloseTo(0.5);
  await expect.poll(() => strength(reason)).toBeCloseTo(1);

  if (!isPhone(page)) {
    const background = () =>
      item.evaluate((el) => getComputedStyle(el).backgroundColor);
    const before = await background();
    await item.hover({ force: true });
    expect(await background()).toBe(before);
  }
});

test("Confirm a member who has never signed in has Force password reset disabled with Hasn't signed in yet", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeForcer(t, true);
  const target = await makeMember({ lastName: `Never${t}` });
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  await click(moreActions(page));
  const item = forceItem(page);
  await expect(item).toBeVisible();
  await expect(item).toBeDisabled();
  await expect(item).toContainText("Hasn't signed in yet");
  await expect(item).not.toContainText("Hasn't set a password yet");
  await shot(page, testInfo, "force-reset-never-signed-in");
});

test("Confirm the reset dialog for a member whose email bounces says the link may not arrive, and Fix email opens Change sign-in email", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeForcer(t, true);
  const target = await makeWithPassword(`Bounce${t}`);
  await markBounced(target.id);
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  const dialog = await openForceDialog(page);
  await expect(
    dialog.getByText(
      `Emails to ${target.email} bounce, so the link may not arrive. Fix their email first.`,
    ),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Reset password" }),
  ).toBeEnabled();
  await shot(page, testInfo, "force-reset-bouncing");

  const fix = { name: "Fix email" };
  await click(
    dialog.getByRole("button", fix).or(dialog.getByRole("link", fix)),
  );
  await expect(
    page.getByRole("heading", {
      name: `Change ${target.name}'s sign-in email`,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: `Reset ${target.name}'s password?` }),
  ).toHaveCount(0);
  // Nothing was reset on the way.
  expect(await resetRows(target.accountId)).toHaveLength(0);
});

test("Confirm the reset dialog for a member whose email works says nothing about bouncing", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeForcer(t, true);
  const target = await makeWithPassword(`Fine${t}`);
  await signIn(context, officer.email);
  await page.goto(profile(target.id));
  const dialog = await openForceDialog(page);
  await expect(dialog.getByText(/bounce/)).toHaveCount(0);
  await expect(dialog.getByText("Fix email")).toHaveCount(0);
});

const OFFICER_LINE =
  "An officer reset your password, so set a new one to sign in.";
const newPasswordHeading = (page: Page) =>
  page.getByRole("heading", { name: "Set a new password" });
const expiredHeading = (page: Page) =>
  page.getByRole("heading", { name: "This link has expired" });
const linksWork = (howLong: string) =>
  `Links to set a new password work for ${howLong}, and only once.`;

test("Confirm the link from an officer's reset opens Set a new password with why, under the heading, and an ordinary link says nothing about an officer", async ({
  page,
}, testInfo) => {
  await page.goto("/reset-password?reset=officer&token=x");
  await expect(newPasswordHeading(page)).toBeVisible();
  await expect(page.getByText(OFFICER_LINE, { exact: true })).toBeVisible();
  await expect(page.getByLabel("New password", { exact: true })).toBeVisible();
  await shot(page, testInfo, "set-a-new-password-after-officer-reset");

  await page.goto("/reset-password?token=x");
  await expect(newPasswordHeading(page)).toBeVisible();
  await expect(page.getByLabel("New password", { exact: true })).toBeVisible();
  await expect(page.getByText(OFFICER_LINE)).toHaveCount(0);
});

test("Confirm an expired link from an officer's reset says links work for 24 hours, and an ordinary expired link says 1 hour", async ({
  page,
}) => {
  await page.goto("/reset-password?reset=officer&error=INVALID_TOKEN");
  await expect(expiredHeading(page)).toBeVisible();
  await expect(
    page.getByText(linksWork("24 hours"), { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("1 hour")).toHaveCount(0);

  await page.goto("/reset-password?error=INVALID_TOKEN");
  await expect(expiredHeading(page)).toBeVisible();
  await expect(
    page.getByText(linksWork("1 hour"), { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("24 hours")).toHaveCount(0);
});
