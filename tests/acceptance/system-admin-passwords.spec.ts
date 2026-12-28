import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { systemAdmins } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  NEW_PASSWORD,
  PASSWORD,
  SYSTEM_ADMINS,
  adminRow,
  auditEntry,
  codeAfter,
  confirmDialog,
  emailsFor,
  fillConfirmCode,
  giveMemberPassword,
  madeUpLastName,
  makeAdminMember,
  makeAdminWithPassword,
  makeSignInAdmin,
  makeSystemAdmin,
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
import { mailTo } from "./system-admin-account-helpers";
import { removeSystemAdminRow, signInSystemAdmin } from "./system-page-helpers";

// A system admin's own password and sign-in (Your account), a
// forced password reset on Admins, the wording on System admins, and the
// "Confirm your identity" step before changing another system admin's sign-in.
// Every test makes its own system admins with fresh emails and removes them.
// The ones about width run at phone and desktop; limits that count the same at
// any width run on desktop only.

needsDatabase();
test.use({ everyTestNeedsEmail: true });

const BAD_CONFIRM_CODE =
  "That code didn't work. Try the newest code in your app.";
const TOO_MANY_CODES = "Too many wrong codes. Wait 15 minutes and try again.";
const TOO_MANY_AGAIN =
  "Too many wrong codes. Enter your password to start again.";
const TOO_MANY_TRIES = "Too many tries. Try again in a few minutes.";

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

test("Confirm changing the password needs the current one, refuses a wrong or too short or unmatched one under its field, then signs out every other device, keeps this one, ends the old password, and emails and logs it", async ({
  page,
  context,
  browser,
}, testInfo) => {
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
      .poll(
        async () =>
          (await mailTo(me.email)).some((e) =>
            e.includes("Your password was changed on"),
          ),
        { message: "a Password changed email queued for them" },
      )
      .toBe(true);
    const changed = (await mailTo(me.email)).find((e) =>
      e.includes("Your password was changed on"),
    )!;
    expect(changed).toContain(
      "Forgot password on the system admin sign-in page",
    );
    expect(changed).not.toContain(PASSWORD);
    expect(changed).not.toContain(NEW_PASSWORD);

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
  test.skip(
    isPhone(page),
    "Counts the same at any width; the same flow runs at both widths in the tests above",
  );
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
      .poll(
        async () =>
          (await mailTo(me.email)).some((e) =>
            e.includes(
              "Two-step sign-in was set up again for your APO App system admin login",
            ),
          ),
        { message: "a notice that two-step sign-in was set up again" },
      )
      .toBe(true);
    const notice = (await mailTo(me.email)).find((e) =>
      e.includes("set up again with a new authenticator app"),
    );
    expect(notice, "the notice says what happened").toBeTruthy();
    expect(notice).toContain(
      "ask another system admin to reset your sign-in now",
    );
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
  test.skip(
    isPhone(page),
    "Counts the same at any width; the same flow runs at both widths in the tests above",
  );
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
      .poll(
        async () =>
          (await mailTo(me.email)).some((e) =>
            e.includes("New backup codes for your APO App system admin login"),
          ),
        { message: "a notice that new backup codes were made" },
      )
      .toBe(true);
    const codesNotice = (await mailTo(me.email)).find((e) =>
      e.includes("New backup codes were made on"),
    );
    expect(codesNotice, "the notice says what happened").toBeTruthy();
    for (const c of newCodes) expect(codesNotice).not.toContain(c);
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
      "They're signed out everywhere now and emailed a link to choose a new one. They can't sign in until they do.",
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

// --- Confirm your identity ---------------------------------------------------------------------

test("Confirm ten wrong codes in a row in Confirm your identity close the dialog with the too-many-codes message, count toward the sign-in limit so even the right code is then refused, and change nothing", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    isPhone(page),
    "Counts the same at any width; the same flow runs at both widths in the tests above",
  );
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
