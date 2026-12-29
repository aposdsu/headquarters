import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { systemAdmins } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { accountButton } from "./system-admin-names-helpers";
import {
  SEEDED,
  click,
  isPhone,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";
import {
  NEW_PASSWORD,
  PASSWORD,
  SETTINGS,
  SYSTEM_ADMINS,
  adminRow,
  auditEntry,
  codeAfter,
  addDialog,
  addSystemAdmin,
  confirmDialog,
  setupLinkDialog,
  emailsFor,
  fillConfirmCode,
  giveMemberPassword,
  expireConfirmation,
  markConfirmed,
  madeUpLastName,
  makeAdminMember,
  makeAdminWithPassword,
  makeSignInAdmin,
  makeSystemAdmin,
  mistypedBackupCode,
  openMore,
  openYourAccount,
  passwordIsAccepted,
  readBackupCodes,
  readKey,
  rowFor,
  sessionsOf,
  signInAndSetUp,
  signsIn,
  test,
  wrongCodeFor,
  enterCode,
} from "./system-admin-passwords-helpers";
import { removeSystemAdminRow, signInSystemAdmin } from "./system-page-helpers";

// A system admin's own password and sign-in (Settings > Your account), a
// forced password reset on Admins, the wording on System admins, and the
// "Confirm it's you" step before changing another system admin's sign-in.
// Every test makes its own system admins with fresh emails and removes them.
// These are desktop screens, like the rest of the system admin's pages.

needsDatabase();
test.use({ everyTestNeedsEmail: true });

const BAD_CONFIRM_CODE =
  "That code didn't work. Try the newest code in your app.";
const BAD_CONFIRM_BACKUP =
  "That backup code didn't work. Check it, or use your authenticator app.";
const TEN_WRONG =
  "After 10 wrong codes in a row, every code is refused for 15 minutes, as at sign-in.";
const TOO_MANY_CODES = "Too many wrong codes. Wait 15 minutes and try again.";
const TOO_MANY_AGAIN =
  "Too many wrong codes. Enter your password to start again.";
const TOO_MANY_TRIES = "Too many tries. Try again in a few minutes.";
const LINK = /https?:\/\/\S+\/system\/set-up\/[\w-]+/;
const EXPIRED =
  "This setup link has expired or was already used. Ask the system admin who added you for a new one.";

const postDone = (page: import("@playwright/test").Page) =>
  page.waitForResponse((r) => r.request().method() === "POST");

/** What an audit entry holds: opened as the seeded admin in a browser of its own. */
async function openAudit(
  browser: import("@playwright/test").Browser,
  baseURL: string | undefined,
  viewport: { width: number; height: number } | null,
) {
  const ctx = await browser.newContext({
    baseURL,
    viewport: viewport ?? undefined,
  });
  await signIn(ctx, SEEDED.admin);
  const p = await ctx.newPage();
  await p.goto("/admin/audit");
  return { ctx, p };
}

// --- Your account -------------------------------------------------------------------

// A member with no session is shown the sign-in screen at the address they
// asked for, so being signed in is told by that heading, not the address.
const signInHeading = (page: Page) =>
  page.getByRole("heading", { level: 1, name: /^Sign in to / });

test("Confirm Settings > Your account, reached from the account menu, holds everything about the system admin's own login, and their own row on System admins has no menu", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "A desktop screen");
  test.setTimeout(180_000);
  const me = await makeSignInAdmin();
  const other = await makeSystemAdmin(undefined, {
    firstName: "Sam",
    lastName: madeUpLastName(),
  });
  try {
    await signInAndSetUp(page, me);
    await click(accountButton(page, me.full));
    await click(page.getByRole("menuitem", { name: "Your account" }));
    await expect(page).toHaveURL(/\/system\/settings/);

    await expect(
      page.getByText("Signing in", { exact: true }).first(),
    ).toBeVisible();
    const email = rowFor(page, me.email).filter({ hasText: "Email" });
    await expect(email.first()).toBeVisible();
    await expect(email.first().getByRole("button")).toHaveCount(0);
    const password = rowFor(page, /Changed [A-Z][a-z]{2} \d{1,2}, \d{4}/);
    await expect(
      password.first().getByRole("button", { name: "Change password" }),
    ).toBeVisible();
    const twoStep = rowFor(page, "On, with an authenticator app");
    await expect(
      twoStep.first().getByRole("button", { name: "Set up again" }),
    ).toBeVisible();
    await expect(
      twoStep.first().getByRole("button", { name: /Turn off/ }),
    ).toHaveCount(0);
    const codes = rowFor(page, "10 of 10 left");
    await expect(
      codes.first().getByRole("button", { name: "Get new codes" }),
    ).toBeVisible();
    await shot(page, testInfo, "your-account");

    // Nowhere else: their own row on System admins offers nothing.
    await page.goto(SYSTEM_ADMINS);
    const mine = rowFor(page, me.email);
    await expect(mine.first()).toContainText("You");
    await expect(mine.first().getByRole("button")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: `More for ${me.full}` }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: `More for ${other.fullName}` }),
    ).toBeVisible();
  } finally {
    await removeSystemAdminRow(me.id);
    await removeSystemAdminRow(other.id);
  }
});

test("Confirm on a computer Settings opens Your account beside the settings sub-navigation, with Your account as the current page", async ({
  page,
  context,
}, testInfo) => {
  test.skip(isPhone(page), "A computer screen");
  const me = await makeSystemAdmin();
  try {
    await signInSystemAdmin(context, me.email);
    await page.goto(SETTINGS);
    await expect(
      page.getByText("Signing in", { exact: true }).first(),
    ).toBeVisible();
    const sub = page
      .getByRole("navigation")
      .filter({ has: page.getByRole("link", { name: "Your account" }) })
      .filter({ has: page.getByRole("link", { name: /^Uploads/ }) })
      .first();
    await expect(sub).toBeVisible();
    await expect(
      sub.getByRole("link", { name: "Your account" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      sub.getByRole("link", { name: /^Uploads/ }),
    ).not.toHaveAttribute("aria-current", "page");
    await shot(page, testInfo, "settings-opens-your-account");
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm on a phone the menu drawer lists Your account after Help, and it opens Settings > Your account", async ({
  page,
  context,
}, testInfo) => {
  test.skip(!isPhone(page), "A phone screen");
  const me = await makeSystemAdmin();
  try {
    await signInSystemAdmin(context, me.email);
    await page.goto("/system");
    const drawer = await openMenu(page);
    const top = async (name: string) =>
      (await drawer
        .getByRole("link", { name, exact: true })
        .or(drawer.getByRole("button", { name, exact: true }))
        .first()
        .boundingBox())!.y;
    const help = await top("Help");
    const account = await top("Your account");
    const signOut = await top("Sign out");
    expect(account).toBeGreaterThan(help);
    expect(signOut).toBeGreaterThan(account);
    await shot(page, testInfo, "drawer-your-account");

    await click(
      drawer
        .getByRole("link", { name: "Your account", exact: true })
        .or(drawer.getByRole("button", { name: "Your account", exact: true }))
        .first(),
    );
    await expect(page).toHaveURL(/\/system\/settings/);
    await expect(
      page.getByText("Signing in", { exact: true }).first(),
    ).toBeVisible();
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm changing the password needs the current one, refuses a wrong or too short or unmatched one under its field, then signs out every other device, keeps this one, ends the old password, and emails and logs it", async ({
  page,
  context,
  browser,
}, testInfo) => {
  test.skip(isPhone(page), "A desktop screen");
  test.setTimeout(120_000);
  const me = await makeAdminWithPassword();
  const otherDevice = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
  });
  try {
    await signInSystemAdmin(context, me.email);
    await signInSystemAdmin(otherDevice, me.email);
    const there = await otherDevice.newPage();
    await there.goto("/system");
    await expect(there).toHaveURL(/\/system$/);

    await openYourAccount(page);
    await click(page.getByRole("button", { name: "Change password" }));
    const current = page.getByLabel("Current password");
    const fresh = page.getByLabel("New password", { exact: true });
    const again = page.getByLabel("Confirm new password");
    const submit = page.getByRole("button", { name: "Change password" });
    await expect(page.getByText("At least 8 characters.")).toBeVisible();
    await expect(
      page.getByText(
        "Changing it signs you out on your other devices. Two-step sign-in stays as it is.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "change-password");

    // A wrong current password: the error is under its field, which is emptied.
    await current.fill("not-the-current-password");
    await fresh.fill(NEW_PASSWORD);
    await again.fill(NEW_PASSWORD);
    await click(submit);
    await expect(
      page.getByText("That's not your current password."),
    ).toBeVisible();
    await expect(current).toHaveValue("");
    await expect(fresh).toHaveValue(NEW_PASSWORD);

    // Too short, then not matching.
    await current.fill(PASSWORD);
    await fresh.fill("short");
    await again.fill("short");
    await click(submit);
    await expect(page.getByText("Use at least 8 characters.")).toBeVisible();
    await current.fill(PASSWORD);
    await fresh.fill(NEW_PASSWORD);
    await again.fill(NEW_PASSWORD + "x");
    await click(submit);
    await expect(
      page.getByText("The new passwords don't match."),
    ).toBeVisible();
    // Nothing changed so far: the other device is still signed in.
    await there.goto("/system");
    await expect(there).toHaveURL(/\/system$/);
    expect(
      await passwordIsAccepted(
        browser,
        testInfo.project.use.baseURL,
        me.email,
        PASSWORD,
      ),
    ).toBe(true);

    await current.fill(PASSWORD);
    await fresh.fill(NEW_PASSWORD);
    await again.fill(NEW_PASSWORD);
    await click(submit);
    await expect(
      page.getByText(
        "Password changed. You were signed out on your other devices.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "password-changed");

    await there.goto("/system");
    await expect(there).toHaveURL(/\/system\/sign-in/);
    await page.goto("/system");
    await expect(page).toHaveURL(/\/system$/);

    expect(
      await passwordIsAccepted(
        browser,
        testInfo.project.use.baseURL,
        me.email,
        PASSWORD,
      ),
    ).toBe(false);
    expect(
      await passwordIsAccepted(
        browser,
        testInfo.project.use.baseURL,
        me.email,
        NEW_PASSWORD,
      ),
    ).toBe(true);

    await expect
      .poll(async () => (await emailsFor(me.email)).length, {
        message: "an email about the password change queued for them",
      })
      .toBeGreaterThan(0);

    const { ctx, p } = await openAudit(
      browser,
      testInfo.project.use.baseURL,
      page.viewportSize(),
    );
    try {
      const entry = auditEntry(p, me.full, "system admin");
      await expect(entry).toBeVisible();
      await shot(p, testInfo, "audit-password-changed");
    } finally {
      await ctx.close();
    }
  } finally {
    await otherDevice.close();
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm a wrong current password tried again and again hits the sign-in limit: after ten wrong ones even the right one is refused with the too-many-tries message and nothing changes", async ({
  page,
  context,
  browser,
}, testInfo) => {
  test.skip(isPhone(page), "A desktop screen");
  test.setTimeout(150_000);
  const me = await makeAdminWithPassword();
  try {
    await signInSystemAdmin(context, me.email);
    await openYourAccount(page);
    await click(page.getByRole("button", { name: "Change password" }));
    const fill = async (current: string) => {
      await page.getByLabel("Current password").fill(current);
      await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
      await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    };
    for (let i = 0; i < 10; i++) {
      await fill("a-wrong-current-password");
      const done = postDone(page);
      await click(page.getByRole("button", { name: "Change password" }));
      await done;
      await expect(
        page.getByText("That's not your current password."),
      ).toBeVisible();
    }
    await fill(PASSWORD);
    await click(page.getByRole("button", { name: "Change password" }));
    await expect(page.getByText(TOO_MANY_TRIES)).toBeVisible();
    await shot(page, testInfo, "too-many-tries");
    expect(
      await passwordIsAccepted(
        browser,
        testInfo.project.use.baseURL,
        me.email,
        PASSWORD,
      ),
    ).toBe(true);
    expect(
      await passwordIsAccepted(
        browser,
        testInfo.project.use.baseURL,
        me.email,
        NEW_PASSWORD,
      ),
    ).toBe(false);
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm setting up two-step sign-in again needs the password first, makes a new authenticator app and new backup codes only once the new code is verified, and the old app and old backup codes stop working", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(isPhone(page), "A desktop screen");
  test.setTimeout(240_000);
  const baseURL = testInfo.project.use.baseURL;
  const me = await makeSignInAdmin();
  try {
    const old = await signInAndSetUp(page, me);
    await openYourAccount(page);
    await click(page.getByRole("button", { name: "Set up again" }));
    await expect(
      page.getByText(
        "To set up two-step sign-in again, enter your password first. Your old authenticator app and backup codes keep working until you finish.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "set-up-again-password");

    await page.getByLabel("Password", { exact: true }).fill("not-my-password");
    await click(page.getByRole("button", { name: "Continue" }));
    await expect(page.getByText("That's not your password.")).toBeVisible();
    await page.getByLabel("Password", { exact: true }).fill(me.password);
    await click(page.getByRole("button", { name: "Continue" }));

    await expect(
      page.getByText("Enter the 6-digit code the app shows."),
    ).toBeVisible();
    const secret = await readKey(page);
    expect(secret).not.toBe(old.secret);
    await enterCode(page, wrongCodeFor(secret));
    await expect(
      page.getByText(
        "That code didn't work. Check the time on your phone is set automatically, then try the newest code.",
      ),
    ).toBeVisible();
    const fresh = await codeAfter(secret, 0);
    await enterCode(page, fresh.code);

    await expect(
      page.getByRole("heading", { name: /Save your (new )?backup codes/ }),
    ).toBeVisible();
    const newCodes = await readBackupCodes(page);
    expect(newCodes).toHaveLength(10);
    expect(newCodes).not.toContain(old.backupCodes[0]);
    await page
      .getByRole("checkbox", { name: /I've saved my (new )?backup codes/ })
      .check();
    await click(page.getByRole("button", { name: /^(Done|Continue)$/ }));
    await shot(page, testInfo, "set-up-again-done");

    // The old app and the old backup codes no longer sign in; the new app does.
    const oldCode = (await codeAfter(old.secret, old.counter)).code;
    expect(
      await signsIn(browser, baseURL, me.email, me.password, { code: oldCode }),
    ).toBe(false);
    expect(
      await signsIn(browser, baseURL, me.email, me.password, {
        backupCode: old.backupCodes[0]!,
      }),
    ).toBe(false);
    const next = await codeAfter(secret, fresh.counter);
    expect(
      await signsIn(browser, baseURL, me.email, me.password, {
        code: next.code,
      }),
    ).toBe(true);

    await expect
      .poll(async () => (await emailsFor(me.email)).length, {
        message: "an email that two-step sign-in was set up again",
      })
      .toBeGreaterThan(0);
    const { ctx, p } = await openAudit(browser, baseURL, page.viewportSize());
    try {
      await expect(auditEntry(p, me.full, "system admin")).toBeVisible();
    } finally {
      await ctx.close();
    }
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm five wrong codes for the new key in Set up two-step sign-in again go back to the password step with the too-many-codes message", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "A desktop screen");
  test.setTimeout(180_000);
  const me = await makeSignInAdmin();
  try {
    await signInAndSetUp(page, me);
    await openYourAccount(page);
    await click(page.getByRole("button", { name: "Set up again" }));
    await page.getByLabel("Password", { exact: true }).fill(me.password);
    await click(page.getByRole("button", { name: "Continue" }));
    await expect(
      page.getByText("Enter the 6-digit code the app shows."),
    ).toBeVisible();
    const secret = await readKey(page);
    for (let i = 0; i < 5; i++) {
      await expect(page.getByText(TOO_MANY_AGAIN)).toHaveCount(0);
      await enterCode(page, wrongCodeFor(secret));
      if (i < 4)
        await expect(
          page.getByText("That code didn't work.", { exact: false }),
        ).toBeVisible();
    }
    await expect(page.getByText(TOO_MANY_AGAIN)).toBeVisible();
    await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Code", { exact: true })).toHaveCount(0);
    await shot(page, testInfo, "set-up-again-too-many");
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm new backup codes need the password and a code from the authenticator app, refuse a wrong one of each, then show ten new codes, end the old ones and email the system admin", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(isPhone(page), "A desktop screen");
  test.setTimeout(240_000);
  const baseURL = testInfo.project.use.baseURL;
  const me = await makeSignInAdmin();
  try {
    const old = await signInAndSetUp(page, me);
    await openYourAccount(page);
    await click(page.getByRole("button", { name: "Get new codes" }));
    await expect(
      page.getByText(
        "Making new codes needs your password and a code from your authenticator app.",
      ),
    ).toBeVisible();
    const password = page.getByLabel("Password", { exact: true });
    const code = page.getByLabel(/code/i);

    // A wrong code with the right password.
    await password.fill(me.password);
    await code.fill(wrongCodeFor(old.secret));
    await click(page.getByRole("button", { name: "Make new codes" }));
    await expect(
      page.getByText("That code didn't work. Try the newest code in your app."),
    ).toBeVisible();
    // A wrong password with a right code.
    const first = await codeAfter(old.secret, old.counter);
    await password.fill("not-my-password");
    await code.fill(first.code);
    await click(page.getByRole("button", { name: "Make new codes" }));
    await expect(page.getByText("That's not your password.")).toBeVisible();

    // Both right. The code from the refused try may not be used again.
    const second = await codeAfter(old.secret, first.counter);
    await password.fill(me.password);
    await code.fill(second.code);
    await click(page.getByRole("button", { name: "Make new codes" }));
    await expect(
      page.getByRole("heading", { name: "Save your new backup codes" }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Each code signs you in once if you lose your phone. Your old codes have stopped working.",
      ),
    ).toBeVisible();
    const newCodes = await readBackupCodes(page);
    expect(newCodes).toHaveLength(10);
    for (const c of old.backupCodes) expect(newCodes).not.toContain(c);
    const done = page.getByRole("button", { name: "Done" });
    await expect(done).toBeDisabled();
    await shot(page, testInfo, "new-backup-codes");
    await page
      .getByRole("checkbox", { name: "I've saved my new backup codes" })
      .check();
    await click(done);
    await expect(
      page.getByText("Done. Your old backup codes no longer work."),
    ).toBeVisible();

    expect(
      await signsIn(browser, baseURL, me.email, me.password, {
        backupCode: old.backupCodes[0]!,
      }),
    ).toBe(false);
    expect(
      await signsIn(browser, baseURL, me.email, me.password, {
        backupCode: newCodes[0]!,
      }),
    ).toBe(true);

    await expect
      .poll(async () => (await emailsFor(me.email)).length, {
        message: "an email about new backup codes",
      })
      .toBeGreaterThan(0);
    const { ctx, p } = await openAudit(browser, baseURL, page.viewportSize());
    try {
      await expect(auditEntry(p, me.full, "system admin")).toBeVisible();
    } finally {
      await ctx.close();
    }
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

// --- Admins: Force password reset ------------------------------------------------------

test("Confirm an admin's menu on Admins has Force password reset, which asks first, signs them out everywhere, emails them a link and is in the audit log with the system admin's name", async ({
  page,
  context,
  browser,
}, testInfo) => {
  test.skip(isPhone(page), "A desktop screen");
  test.setTimeout(90_000);
  const baseURL = testInfo.project.use.baseURL;
  const me = await makeAdminWithPassword();
  const target = await makeAdminMember();
  // Only someone with a password can be made to choose a new one.
  await giveMemberPassword(target.accountId);
  const theirs = await browser.newContext({ baseURL });
  try {
    await signIn(theirs, target.email);
    const theirPage = await theirs.newPage();
    await theirPage.goto("/");
    await expect(signInHeading(theirPage)).toHaveCount(0);

    await signInSystemAdmin(context, me.email);
    await page.goto("/system/admins");
    await openMore(page, target.full);
    const force = page.getByRole("menuitem", { name: "Force password reset…" });
    await expect(force).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Remove admin role…" }),
    ).toBeVisible();
    await click(force);

    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", {
        name: `Make ${target.full} choose a new password?`,
      }),
    ).toBeVisible();
    await expect(dialog).toContainText(
      "They're signed out everywhere now and emailed a link to choose a new one. They can't sign in until they do. Use this when someone else may know their password.",
    );
    await shot(page, testInfo, "force-password-reset-asks");
    // Cancel changes nothing.
    await click(dialog.getByRole("button", { name: "Cancel" }));
    await expect(dialog).toBeHidden();
    await theirPage.goto("/");
    await expect(signInHeading(theirPage)).toHaveCount(0);

    await openMore(page, target.full);
    await click(force);
    await click(
      page
        .getByRole("dialog")
        .getByRole("button", { name: "Force password reset" }),
    );
    await expect(
      page.getByText(`${target.full} was signed out and emailed a link.`),
    ).toBeVisible();
    await shot(page, testInfo, "force-password-reset-done");

    await theirPage.goto("/");
    await expect(signInHeading(theirPage)).toBeVisible();
    await expect
      .poll(
        async () => (await emailsFor(target.accountId, target.email)).length,
        {
          message: "an email to the admin queued",
        },
      )
      .toBeGreaterThan(0);

    const { ctx, p } = await openAudit(browser, baseURL, page.viewportSize());
    try {
      await expect(auditEntry(p, me.full, target.full)).toBeVisible();
    } finally {
      await ctx.close();
    }
  } finally {
    await theirs.close();
    await target.release();
    await removeSystemAdminRow(me.id);
  }
});

// --- System admins: wording and your own row -----------------------------------------------

test("Confirm each other system admin's menu says what it does, with Reset password and two-step sign-in or Make a new setup link and Remove system admin, and their own row is marked You with no menu", async ({
  page,
  context,
}, testInfo) => {
  test.skip(isPhone(page), "A desktop screen");
  const me = await makeAdminWithPassword();
  const setUp = await makeSystemAdmin(undefined, {
    firstName: "Sam",
    lastName: madeUpLastName(),
  });
  const waiting = await makeSystemAdmin(undefined, { unnamed: true });
  await getDb()
    .update(systemAdmins)
    .set({ twoFactorEnabled: false })
    .where(eq(systemAdmins.id, waiting.id));
  try {
    await signInSystemAdmin(context, me.email);
    await page.goto(SYSTEM_ADMINS);

    const mine = rowFor(page, me.email).first();
    await expect(mine).toContainText("You");
    await expect(mine.getByRole("button")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: `More for ${me.full}` }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /^Reset$|^Remove$/ }),
    ).toHaveCount(0);

    await openMore(page, setUp.fullName!);
    await expect(
      page.getByRole("menuitem", {
        name: "Reset password and two-step sign-in…",
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Remove system admin…" }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Make a new setup link…" }),
    ).toHaveCount(0);
    await shot(page, testInfo, "system-admin-menu");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    await click(
      rowFor(page, waiting.email)
        .first()
        .getByRole("button", { name: /^More for / }),
    );
    await expect(
      page.getByRole("menuitem", { name: "Make a new setup link…" }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Remove system admin…" }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", {
        name: "Reset password and two-step sign-in…",
      }),
    ).toHaveCount(0);
  } finally {
    await removeSystemAdminRow(me.id);
    await removeSystemAdminRow(setUp.id);
    await removeSystemAdminRow(waiting.id);
  }
});

// --- Confirm it's you ---------------------------------------------------------------------

test("Confirm resetting another system admin asks Confirm it's you first for an authenticator code and never a password, a wrong code or Cancel changes nothing, and the right one leads to the reset with a setup link, an email to them and an audit entry", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(isPhone(page), "A desktop screen");
  test.setTimeout(240_000);
  const baseURL = testInfo.project.use.baseURL;
  const me = await makeSignInAdmin();
  const target = await makeSystemAdmin(undefined, {
    firstName: "Sam",
    lastName: madeUpLastName(),
  });
  const theirs = await browser.newContext({ baseURL });
  try {
    const auth = await signInAndSetUp(page, me);
    await signInSystemAdmin(theirs, target.email);
    const theirPage = await theirs.newPage();
    await theirPage.goto("/system");
    await expect(theirPage).toHaveURL(/\/system$/);

    await page.goto(SYSTEM_ADMINS);
    const resetItem = () =>
      page.getByRole("menuitem", {
        name: "Reset password and two-step sign-in…",
      });
    await openMore(page, target.fullName!);
    await click(resetItem());

    const dialog = confirmDialog(page);
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(
        "System admins can change anything in the app, so this needs a code from your authenticator app first.",
      ),
    ).toBeVisible();
    await expect(dialog.getByLabel("6-digit code")).toBeFocused();
    await expect(
      dialog.getByText("From your authenticator app."),
    ).toBeVisible();
    await expect(
      dialog.getByText("You won't be asked again for 15 minutes."),
    ).toBeVisible();
    await expect(dialog.getByLabel(/password/i)).toHaveCount(0);
    await shot(page, testInfo, "confirm-its-you");

    // Pressing Confirm with nothing typed, or too few digits, asks for more.
    await click(dialog.getByRole("button", { name: "Confirm" }));
    await expect(dialog.getByText("Enter the 6-digit code.")).toBeVisible();
    await dialog.getByLabel("6-digit code").fill("123");
    await click(dialog.getByRole("button", { name: "Confirm" }));
    await expect(dialog.getByText("Enter all 6 digits.")).toBeVisible();

    // A wrong code changes nothing and says how many wrong ones are allowed.
    const wrong = postDone(page);
    await fillConfirmCode(page, wrongCodeFor(auth.secret));
    await wrong;
    await expect(dialog.getByText(BAD_CONFIRM_CODE)).toBeVisible();
    await expect(dialog.getByText(TEN_WRONG)).toBeVisible();
    await shot(page, testInfo, "confirm-its-you-wrong-code");
    expect(await sessionsOf(target.id)).toBe(1);
    expect((await adminRow(target.id))?.twoFactorEnabled).toBe(true);

    // Cancel closes it with nothing changed.
    await click(dialog.getByRole("button", { name: "Cancel" }));
    await expect(dialog).toBeHidden();
    expect(await sessionsOf(target.id)).toBe(1);

    await openMore(page, target.fullName!);
    await click(resetItem());
    const right = await codeAfter(auth.secret, auth.counter);
    await fillConfirmCode(page, right.code);

    const ask = page.getByRole("dialog");
    await expect(
      ask.getByRole("heading", {
        name: `Reset ${target.fullName}'s password and two-step sign-in?`,
      }),
    ).toBeVisible();
    await expect(ask).toContainText(
      "Both stop working and they're signed out everywhere now. You get a setup link to send them, and they can't sign in until they use it.",
    );
    expect(await sessionsOf(target.id)).toBe(1);
    await click(ask.getByRole("button", { name: "Reset sign-in" }));

    await expect(
      page.getByRole("heading", { name: "Send them their setup link" }),
    ).toBeVisible();
    const link = (await page.locator("body").innerText()).match(LINK)?.[0];
    expect(link, "the setup link is shown as text").toBeTruthy();
    await shot(page, testInfo, "reset-setup-link");
    await click(page.getByRole("button", { name: "Done" }));

    await expect(rowFor(page, target.fullName!).first()).toContainText(
      "Not set up yet",
    );
    expect(await sessionsOf(target.id)).toBe(0);
    expect((await adminRow(target.id))?.twoFactorEnabled).toBe(false);
    await theirPage.goto("/system");
    await expect(theirPage).toHaveURL(/\/system\/sign-in/);

    // They are told, and the email never carries the setup link.
    await expect
      .poll(async () => (await emailsFor(target.email)).length, {
        message: "an email to the system admin who was reset",
      })
      .toBeGreaterThan(0);
    for (const e of await emailsFor(target.email))
      expect(e).not.toContain("/system/set-up/");

    const { ctx, p } = await openAudit(browser, baseURL, page.viewportSize());
    try {
      await expect(auditEntry(p, me.full, target.fullName!)).toBeVisible();
    } finally {
      await ctx.close();
    }
  } finally {
    await theirs.close();
    await removeSystemAdminRow(me.id);
    await removeSystemAdminRow(target.id);
  }
});

test("Confirm a backup code works for Confirm it's you and a wrong one is refused, and once confirmed, removing another system admin emails them and making a new setup link asks nothing more and stops the old link", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(isPhone(page), "A desktop screen");
  test.setTimeout(240_000);
  const baseURL = testInfo.project.use.baseURL;
  const me = await makeSignInAdmin();
  const leaving = await makeSystemAdmin(undefined, {
    firstName: "Lee",
    lastName: madeUpLastName(),
  });
  const newcomer = `new-${madeUpLastName().toLowerCase()}@example.test`;
  try {
    const auth = await signInAndSetUp(page, me);
    await page.goto(SYSTEM_ADMINS);

    await openMore(page, leaving.fullName!);
    await click(page.getByRole("menuitem", { name: "Remove system admin…" }));
    const dialog = confirmDialog(page);
    await click(
      dialog.getByRole("button", { name: "Use a backup code instead" }),
    );
    await expect(dialog.getByLabel("Backup code")).toBeVisible();
    await expect(dialog.getByLabel("6-digit code")).toHaveCount(0);
    await expect(
      dialog.getByText(
        "One of the codes you saved when you set up two-step sign-in. Each works once.",
      ),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", {
        name: "Use your authenticator app instead",
      }),
    ).toBeVisible();
    await shot(page, testInfo, "confirm-its-you-backup-code");

    const wrong = postDone(page);
    await dialog
      .getByLabel("Backup code")
      .fill(mistypedBackupCode(auth.backupCodes));
    await click(dialog.getByRole("button", { name: "Confirm" }));
    await wrong;
    await expect(dialog.getByText(BAD_CONFIRM_BACKUP)).toBeVisible();
    expect(await adminRow(leaving.id)).toBeTruthy();

    await dialog.getByLabel("Backup code").fill(auth.backupCodes[0]!);
    await click(dialog.getByRole("button", { name: "Confirm" }));
    const ask = page.getByRole("dialog");
    await expect(
      ask.getByRole("heading", {
        name: `Remove ${leaving.fullName} as a system admin?`,
      }),
    ).toBeVisible();
    await expect(ask).toContainText(
      "They're signed out everywhere now and can't sign in again. What they changed stays, with their name in the logs. Every system admin gets an email about it.",
    );
    await click(ask.getByRole("button", { name: "Remove system admin" }));
    await expect(
      page.getByText(`${leaving.fullName} was removed.`),
    ).toBeVisible();
    expect(await adminRow(leaving.id)).toBeUndefined();
    await expect
      .poll(async () => (await emailsFor(leaving.email)).length, {
        message: "an email to the removed system admin",
      })
      .toBeGreaterThan(0);

    // Confirmed: Add goes straight through with nothing asked, and the setup
    // link is shown to send.
    await addSystemAdmin(page, newcomer);
    const shown = setupLinkDialog(page);
    await expect(shown).toBeVisible();
    await expect(
      shown.getByRole("button", { name: "Copy setup link" }),
    ).toBeVisible();
    await expect(confirmDialog(page)).toHaveCount(0);
    const first = (await shown.innerText()).match(LINK)?.[0];
    expect(first).toBeTruthy();
    await click(shown.getByRole("button", { name: "Done" }));
    await expect(shown).toBeHidden();

    await click(
      rowFor(page, newcomer)
        .first()
        .getByRole("button", { name: /^More for / }),
    );
    await click(page.getByRole("menuitem", { name: "Make a new setup link…" }));
    const link = page.getByRole("dialog");
    await expect(
      link.getByRole("heading", {
        name: `Make a new setup link for ${newcomer}?`,
      }),
    ).toBeVisible();
    await expect(confirmDialog(page)).toHaveCount(0);
    await expect(link).toContainText("The link you sent before stops working.");
    await click(link.getByRole("button", { name: "Make new link" }));
    await expect(
      page.getByRole("heading", { name: "Send them their setup link" }),
    ).toBeVisible();
    const second = (await page.locator("body").innerText()).match(LINK)?.[0];
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    await shot(page, testInfo, "new-setup-link");

    const fresh = await browser.newContext({ baseURL });
    try {
      const p = await fresh.newPage();
      await p.goto(new URL(first!).pathname);
      await expect(p.getByText(EXPIRED)).toBeVisible();
      await p.goto(new URL(second!).pathname);
      await expect(
        p.getByRole("heading", { name: "Set up your account" }),
      ).toBeVisible();
    } finally {
      await fresh.close();
    }
  } finally {
    await removeSystemAdminRow(me.id);
    await removeSystemAdminRow(leaving.id);
    await getDb().delete(systemAdmins).where(eq(systemAdmins.email, newcomer));
  }
});

test("Confirm adding a system admin asks Confirm it's you first when this session hasn't confirmed lately, a wrong code or Cancel adds nobody, the right code adds them at once and shows the setup link, and once confirmed Add asks nothing", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "A desktop screen");
  test.setTimeout(240_000);
  const me = await makeSignInAdmin();
  const first = `new-${madeUpLastName().toLowerCase()}@example.test`;
  const second = `new-${madeUpLastName().toLowerCase()}@example.test`;
  const added = async (email: string) =>
    (
      await getDb()
        .select()
        .from(systemAdmins)
        .where(eq(systemAdmins.email, email))
    ).length;
  try {
    const auth = await signInAndSetUp(page, me);
    await page.goto(SYSTEM_ADMINS);

    // Not confirmed yet: Add asks for a code first.
    await addSystemAdmin(page, first);
    const dialog = confirmDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("6-digit code")).toBeFocused();
    await expect(dialog.getByLabel(/password/i)).toHaveCount(0);
    await shot(page, testInfo, "add-asks-confirm-its-you");
    expect(await added(first)).toBe(0);

    // A wrong code adds nobody.
    const wrong = postDone(page);
    await fillConfirmCode(page, wrongCodeFor(auth.secret));
    await wrong;
    await expect(dialog.getByText(BAD_CONFIRM_CODE)).toBeVisible();
    expect(await added(first)).toBe(0);

    // Cancel adds nobody either.
    await click(dialog.getByRole("button", { name: "Cancel" }));
    await expect(dialog).toBeHidden();
    await expect(rowFor(page, first)).toHaveCount(0);
    expect(await added(first)).toBe(0);

    // The right code adds them straight away: no "are you sure" step.
    // The Add dialog is still open with the email typed.
    await click(
      addDialog(page).getByRole("button", { name: "Add system admin" }),
    );
    await expect(dialog).toBeVisible();
    const right = await codeAfter(auth.secret, auth.counter);
    await fillConfirmCode(page, right.code);
    const shown = setupLinkDialog(page);
    await expect(shown).toBeVisible();
    await expect(shown).toContainText(first);
    await expect(
      shown.getByRole("button", { name: "Copy setup link" }),
    ).toBeVisible();
    await expect(confirmDialog(page)).toHaveCount(0);
    await click(shown.getByRole("button", { name: "Done" }));
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(rowFor(page, first).first()).toContainText("Not set up yet");
    expect(await added(first)).toBe(1);
    await shot(page, testInfo, "add-after-confirm");

    // Confirmed in the last 15 minutes: the next Add asks nothing.
    await addSystemAdmin(page, second);
    await expect(setupLinkDialog(page)).toContainText(second);
    await expect(confirmDialog(page)).toHaveCount(0);
    expect(await added(second)).toBe(1);
  } finally {
    await removeSystemAdminRow(me.id);
    await getDb().delete(systemAdmins).where(eq(systemAdmins.email, first));
    await getDb().delete(systemAdmins).where(eq(systemAdmins.email, second));
  }
});

test("Confirm Add asks for the code again when the server no longer holds the confirmation the page thought it had, and adds them once the right code is given", async ({
  page,
}) => {
  test.skip(isPhone(page), "A desktop screen");
  test.setTimeout(240_000);
  const me = await makeSignInAdmin();
  const email = `new-${madeUpLastName().toLowerCase()}@example.test`;
  const added = async () =>
    (
      await getDb()
        .select()
        .from(systemAdmins)
        .where(eq(systemAdmins.email, email))
    ).length;
  try {
    const auth = await signInAndSetUp(page, me);
    await page.goto(SYSTEM_ADMINS);
    // Confirm through another change, so the page believes it is confirmed.
    const other = await makeSystemAdmin(undefined, {
      firstName: "Lee",
      lastName: madeUpLastName(),
    });
    try {
      await page.reload();
      await openMore(page, other.fullName!);
      await click(page.getByRole("menuitem", { name: "Remove system admin…" }));
      const right = await codeAfter(auth.secret, auth.counter);
      await fillConfirmCode(page, right.code);
      await click(
        page
          .getByRole("dialog")
          .getByRole("button", { name: "Remove system admin" }),
      );
      await expect(
        page.getByText(`${other.fullName} was removed.`),
      ).toBeVisible();

      // The 15 minutes run out behind the page's back.
      await expireConfirmation(me.id);
      await addSystemAdmin(page, email);
      await expect(confirmDialog(page)).toBeVisible();
      expect(await added()).toBe(0);

      const again = await codeAfter(auth.secret, right.counter);
      await fillConfirmCode(page, again.code);
      await expect(setupLinkDialog(page)).toContainText(email);
      expect(await added()).toBe(1);
    } finally {
      await removeSystemAdminRow(other.id);
    }
  } finally {
    await removeSystemAdminRow(me.id);
    await getDb().delete(systemAdmins).where(eq(systemAdmins.email, email));
  }
});

test("Confirm ten wrong codes in a row in Confirm it's you close the dialog with the too-many-codes message, count toward the sign-in limit so even the right code is then refused, and change nothing", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(isPhone(page), "A desktop screen");
  test.setTimeout(240_000);
  const me = await makeSignInAdmin();
  const target = await makeSystemAdmin(undefined, {
    firstName: "Sam",
    lastName: madeUpLastName(),
  });
  // Their own browser: signing them in on the page's would make the page them.
  const theirs = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
  });
  try {
    const auth = await signInAndSetUp(page, me);
    // A session of theirs, which a reset would end.
    await signInSystemAdmin(theirs, target.email);
    expect(await sessionsOf(target.id)).toBe(1);
    await page.goto(SYSTEM_ADMINS);
    await openMore(page, target.fullName!);
    await click(
      page.getByRole("menuitem", {
        name: "Reset password and two-step sign-in…",
      }),
    );
    const dialog = confirmDialog(page);
    await expect(dialog).toBeVisible();
    for (let i = 0; i < 10; i++) {
      const done = postDone(page);
      await fillConfirmCode(page, wrongCodeFor(auth.secret));
      await done;
      if (i < 9) await expect(dialog.getByText(BAD_CONFIRM_CODE)).toBeVisible();
    }
    await expect(page.getByText(TOO_MANY_CODES)).toBeVisible();
    await expect(dialog).toBeHidden();
    await shot(page, testInfo, "too-many-wrong-codes");

    // The right code is refused now, and the other system admin is untouched.
    await openMore(page, target.fullName!);
    await click(
      page.getByRole("menuitem", {
        name: "Reset password and two-step sign-in…",
      }),
    );
    const right = await codeAfter(auth.secret, auth.counter);
    const done = postDone(page);
    await fillConfirmCode(page, right.code);
    await done;
    await expect(
      page.getByRole("heading", {
        name: `Reset ${target.fullName}'s password and two-step sign-in?`,
      }),
    ).toHaveCount(0);
    expect(await sessionsOf(target.id)).toBe(1);
    expect((await adminRow(target.id))?.twoFactorEnabled).toBe(true);
  } finally {
    await theirs.close();
    await removeSystemAdminRow(me.id);
    await removeSystemAdminRow(target.id);
  }
});
