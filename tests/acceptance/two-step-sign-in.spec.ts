import { signIn } from "../support/auth";
import { checkAccessibility, expect, test } from "../support/test";
import {
  connectGoogle,
  expectHome,
  throughGoogle,
} from "./google-sign-in-helpers";
import { asSystemAdmin } from "./system-page-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";
import {
  ACCOUNT,
  AUTHENTICATOR,
  EMAIL_KIND,
  PASSWORD,
  SYSTEM_SETTINGS,
  configure,
  emailedCode,
  emailedCodeCount,
  enterCode,
  finishAuthenticatorSetup,
  makeAdminMember,
  makeMember,
  memberBrowser,
  readKey,
  saveBackupCodes,
  setUpFromAccount,
  setupHeading,
  stepHeading,
  submitPassword,
  totp,
  twoStepBox,
  useBackupCode,
  wrongCode,
} from "./two-step-sign-in-helpers";
import { choose } from "./roster-helpers";

// Two-step sign-in for admins and members: the system admin's two settings
// (Off, Optional or Required, for admins and for everyone) under /system/settings,
// the setup and code screens at sign-in, and Settings > Account. The switch-off
// half is in two-step-sign-in.switches-off.spec.ts.
//
// Every test takes the system admin login (asSystemAdmin holds its lock), so
// they run one at a time, and puts the settings back to Off for admins and for
// everyone, with the kinds as they were, before it ends. The member is a second
// browser, so the system admin stays signed in.
//
// Assumed markup, from the design:
// - /system/settings has the Two-step sign-in group (a link row, or inline on
//   the page) with selects "For everyone" and "For admins", checkboxes
//   "An authenticator app (like Google Authenticator)" and "A code sent by
//   email", and a button "Save changes". The page's summary line for the pair is
//   text such as "Required for admins, optional for members".
// - Settings > Account has a region "Two-step sign-in" with a label "On" or
//   "Off", rows "Authenticator app", "Codes by email" and "Backup codes" ("10 of
//   10 left"), a "Set up two-step sign-in" button when Optional and not set up,
//   and a "Turn off two-step sign-in…" button, whose dialog asks for the
//   "Password".
// - Setup and the code step at sign-in are on the sign-in page, with the system
//   admin login's wording. Emailed codes are in the outbox as six digits.
//
// Each test puts the settings back in a finally. If a test times out, Playwright
// may not let that finally finish, so a timed-out run can leave the settings on;
// the next test's configure() always sets both levels itself, and the last
// restore (or the system admin) puts them back to Off.
//
// Codes are RFC 6238 TOTP computed from the key the setup screen shows. Better
// Auth refuses a code twice in one 30-second window, so a second sign-in in the
// same test uses a backup code.
needsDatabase();

const SIGN_IN = "Sign in to APO HQ";
const APP_STEP = "Enter the 6-digit code from your authenticator app.";
const BAD_CODE = "That code didn't work. Try the newest code in the app.";

test.setTimeout(120_000);

test("Confirm when two-step sign-in is required for admins with an authenticator app, an admin must set one up and save backup codes before continuing", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const admin = await makeAdminMember();
  const plain = await makeMember({ password: true });
  try {
    await asSystemAdmin(page, async () => {
      const { restore, confirmed } = await configure(page, {
        everyone: "Off",
        admins: "Required",
        kinds: { authenticator: true, email: false },
      });
      try {
        expect(confirmed).toBe("Require two-step sign-in for admins?");
        const { page: m, context } = await memberBrowser(
          browser,
          page,
          baseURL!,
        );
        await submitPassword(m, admin.email);
        await expect(setupHeading(m)).toBeVisible();
        await expect(
          m.getByText("Your account needs it before you continue."),
        ).toBeVisible();
        await expect(m.getByLabel("Code", { exact: true })).toBeVisible();
        await checkAccessibility(m);
        await shot(m, testInfo, "admin-setup");

        // Until setup is finished, nothing else opens.
        await m.goto("/");
        await expect(m.getByRole("heading", { name: SIGN_IN })).toBeVisible();

        await submitPassword(m, admin.email);
        await expect(setupHeading(m)).toBeVisible();
        await expect(m.getByLabel("Code", { exact: true })).toBeVisible();
        const secret = await readKey(m);
        await enterCode(m, wrongCode(secret));
        await expect(m.getByText(BAD_CODE)).toBeVisible();
        await enterCode(m, totp(secret));
        await expect(
          m.getByRole("heading", { name: "Save your backup codes" }),
        ).toBeVisible();
        await shot(m, testInfo, "admin-backup-codes");
        await saveBackupCodes(m);
        await expectHome(m);

        // The next sign-in asks for a code.
        await context.clearCookies();
        await submitPassword(m, admin.email);
        await expect(stepHeading(m)).toBeVisible();
        await expect(m.getByText(APP_STEP)).toBeVisible();
        await shot(m, testInfo, "admin-code-step");
        await context.close();

        // A member who isn't an admin is not asked.
        const other = await memberBrowser(browser, page, baseURL!);
        await submitPassword(other.page, plain.email);
        await expectHome(other.page);
        await other.context.close();
      } finally {
        await restore();
      }
    });
  } finally {
    await admin.release();
  }
});

test("Confirm when two-step sign-in is required for everyone with email codes allowed, a member is emailed a code and let in only once it's entered", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const member = await makeMember({ password: true });
  await asSystemAdmin(page, async () => {
    const { restore, confirmed } = await configure(page, {
      everyone: "Required",
      kinds: { authenticator: false, email: true },
    });
    try {
      expect(confirmed).toBe("Require two-step sign-in for everyone?");
      const { page: m, context } = await memberBrowser(browser, page, baseURL!);

      // First time: setup by emailed code, then backup codes.
      await submitPassword(m, member.email);
      await expect(setupHeading(m)).toBeVisible();
      await expect(
        m.getByText(
          /^Enter the 6-digit code we emailed to \w•+@example\.test\.$/,
        ),
      ).toBeVisible();
      await shot(m, testInfo, "email-setup");
      const first = await emailedCode(member.email);
      await m.goto("/");
      await expect(m.getByRole("heading", { name: SIGN_IN })).toBeVisible();

      await submitPassword(m, member.email);
      await expect(setupHeading(m)).toBeVisible();
      const sent = await emailedCodeCount(member.email);
      await enterCode(m, first === "000000" ? "111111" : "000000");
      await expect(
        m.getByText("That code isn't right. Check the email and try again."),
      ).toBeVisible();
      await enterCode(m, await emailedCode(member.email, sent - 1));
      await saveBackupCodes(m);
      await expectHome(m);

      // Every later sign-in: a new emailed code is asked for, and nothing opens without it.
      await context.clearCookies();
      const before = await emailedCodeCount(member.email);
      await submitPassword(m, member.email);
      await expect(stepHeading(m)).toBeVisible();
      const ask = m
        .getByRole("button", { name: "Email me a code" })
        .or(m.getByRole("link", { name: "Email me a code" }));
      if (await ask.count()) await click(ask);
      await expect(
        m.getByText(
          /^We emailed a 6-digit code to \w•+@example\.test\. It works for 10 minutes\.$/,
        ),
      ).toBeVisible();
      await shot(m, testInfo, "email-code-step");
      await m.goto("/");
      await expect(m.getByRole("heading", { name: SIGN_IN })).toBeVisible();

      const beforeLast = await emailedCodeCount(member.email);
      await submitPassword(m, member.email);
      await expect(stepHeading(m)).toBeVisible();
      if (await ask.count()) await click(ask);
      await expect(m.getByText(/^We emailed a 6-digit code to /)).toBeVisible();
      const code = await emailedCode(member.email, beforeLast);
      await enterCode(m, code);
      await expectHome(m);
      await context.close();
    } finally {
      await restore();
    }
  });
});

test("Confirm a member who signs in with Google is still asked for the second step when Google returns", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const member = await makeMember({ password: true });
  await asSystemAdmin(page, async () => {
    const { page: m, context } = await memberBrowser(browser, page, baseURL!);
    await signIn(context, member.email);
    await connectGoogle(m, member.address);
    await context.clearCookies();

    const { restore } = await configure(page, {
      everyone: "Required",
      kinds: { authenticator: true, email: false },
    });
    try {
      await m.goto("/");
      await click(
        m
          .getByRole("button", { name: "Sign in with Google" })
          .or(m.getByRole("link", { name: "Sign in with Google" })),
      );
      await throughGoogle(m, member.address);
      // Google said who it is; the second step still comes before anything else.
      await expect(setupHeading(m)).toBeVisible();
      await shot(m, testInfo, "google-setup");
      await m.goto("/");
      await expect(m.getByRole("heading", { name: SIGN_IN })).toBeVisible();

      await click(
        m
          .getByRole("button", { name: "Sign in with Google" })
          .or(m.getByRole("link", { name: "Sign in with Google" })),
      );
      await throughGoogle(m, member.address);
      const { backupCodes } = await finishAuthenticatorSetup(m);
      await expectHome(m);

      // Set up now: Google is followed by a code.
      await context.clearCookies();
      await m.goto("/");
      await click(
        m
          .getByRole("button", { name: "Sign in with Google" })
          .or(m.getByRole("link", { name: "Sign in with Google" })),
      );
      await throughGoogle(m, member.address);
      await expect(stepHeading(m)).toBeVisible();
      await expect(m.getByText(APP_STEP)).toBeVisible();
      await shot(m, testInfo, "google-code-step");
      await useBackupCode(m, backupCodes[0]!);
      await expectHome(m);
      await context.close();
    } finally {
      await restore();
    }
  });
});

test("Confirm with both settings Off, the default, a member signs in with only their password and Settings, Account has no two-step box", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const member = await makeMember({ password: true });
  const admin = await makeAdminMember();
  try {
    await asSystemAdmin(page, async () => {
      await page.goto(SYSTEM_SETTINGS);
      await expect(page.getByText("Off for admins and members")).toBeVisible();
      await shot(page, testInfo, "settings-off");
      await click(
        page
          .getByRole("main")
          .getByRole("link", { name: /Two-step sign-in/ })
          .first(),
      );
      await expect(
        page.getByRole("combobox", { name: "For everyone" }),
      ).toHaveText(/Off/);
      await expect(
        page.getByRole("combobox", { name: "For admins" }),
      ).toHaveText(/Off/);

      for (const who of [member, admin]) {
        const m = await memberBrowser(browser, page, baseURL!);
        await submitPassword(m.page, who.email);
        await expectHome(m.page);
        await m.page.goto(ACCOUNT);
        await expect(
          m.page.getByRole("heading", { name: "Email and password" }),
        ).toBeVisible();
        await expect(twoStepBox(m.page)).toHaveCount(0);
        await expect(m.page.getByText("Set up two-step sign-in")).toHaveCount(
          0,
        );
        await m.context.close();
      }
    });
  } finally {
    await admin.release();
  }
});

test("Confirm when two-step sign-in is Optional a member sets it up from Settings, Account, is asked for a code at every sign-in, and can turn it off", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const member = await makeMember({ password: true });
  await asSystemAdmin(page, async () => {
    const { restore } = await configure(page, {
      everyone: "Optional",
      kinds: { authenticator: true, email: false },
    });
    try {
      const { page: m, context } = await memberBrowser(browser, page, baseURL!);
      await signIn(context, member.email);
      await m.goto(ACCOUNT);
      const box = twoStepBox(m);
      await expect(box.getByText("Off", { exact: true })).toBeVisible();
      await expect(
        box.getByText(
          "Add a second step when you sign in, so a stolen password isn't enough.",
        ),
      ).toBeVisible();
      await expect(
        box.getByRole("button", { name: "Turn off two-step sign-in…" }),
      ).toHaveCount(0);
      await checkAccessibility(m);
      await shot(m, testInfo, "account-off");

      const { backupCodes } = await setUpFromAccount(m);
      await expect(box.getByText("Authenticator app")).toBeVisible();
      await expect(box.getByText("10 of 10 left")).toBeVisible();
      await expect(
        box.getByRole("button", { name: "Make new codes…" }),
      ).toBeVisible();
      await expect(
        box.getByText(
          "Your chapter requires two-step sign-in, so it can't be turned off.",
        ),
      ).toHaveCount(0);
      await shot(m, testInfo, "account-on");

      // Every sign-in now asks for a code.
      await context.clearCookies();
      await submitPassword(m, member.email);
      await expect(stepHeading(m)).toBeVisible();
      await expect(m.getByText(APP_STEP)).toBeVisible();
      await useBackupCode(m, backupCodes[0]!);
      await expectHome(m);

      // Turning it off asks for the password, then nobody asks for a code.
      await m.goto(ACCOUNT);
      await click(
        box.getByRole("button", { name: "Turn off two-step sign-in…" }),
      );
      const dialog = m
        .getByRole("alertdialog")
        .or(m.getByRole("dialog"))
        .first();
      await expect(
        dialog.getByRole("heading", { name: "Turn off two-step sign-in?" }),
      ).toBeVisible();
      await expect(
        dialog.getByText(
          "You'll sign in with only your password or Google. Your authenticator app and backup codes stop working.",
        ),
      ).toBeVisible();
      await dialog
        .getByLabel("Password", { exact: true })
        .fill("not-the-password-at-all");
      await click(
        dialog.getByRole("button", { name: "Turn off", exact: true }),
      );
      await expect(dialog.getByText("That's not your password.")).toBeVisible();
      await dialog.getByLabel("Password", { exact: true }).fill(PASSWORD);
      await shot(m, testInfo, "turn-off");
      await click(
        dialog.getByRole("button", { name: "Turn off", exact: true }),
      );
      await expect(m.getByText("Two-step sign-in turned off.")).toBeVisible();
      await expect(box.getByText("Off", { exact: true })).toBeVisible();

      await context.clearCookies();
      await submitPassword(m, member.email);
      await expectHome(m);
      await context.close();
    } finally {
      await restore();
    }
  });
});

test("Confirm the admins' setting can't be set lower than the setting for everyone", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await page.goto(SYSTEM_SETTINGS);
    await click(
      page
        .getByRole("main")
        .getByRole("link", { name: /Two-step sign-in/ })
        .first(),
    );
    await expect(
      page.getByText("Nobody is asked for a code, except the system admin."),
    ).toBeVisible();
    await expect(
      page.getByText("Backup codes always come with it."),
    ).toBeVisible();

    const adminsOptions = async () => {
      const select = page.getByRole("combobox", { name: "For admins" });
      if ((await select.evaluate((el) => el.tagName)) !== "SELECT")
        await click(select);
      const names = await page.getByRole("option").allInnerTexts();
      await page.keyboard.press("Escape");
      return names.map((n) => n.trim());
    };

    await choose(page, "For everyone", "Optional");
    await expect(
      page
        .getByText("Each member can turn it on in their own Settings.")
        .first(),
    ).toBeVisible();
    await expect(
      page.getByText("Can't be lower than Everyone's setting."),
    ).toBeVisible();
    expect(await adminsOptions()).toEqual(["Optional", "Required"]);
    await shot(page, testInfo, "admins-at-least-optional");

    await choose(page, "For everyone", "Required");
    await expect(page.getByText("Included in Everyone.")).toBeVisible();
    expect(await adminsOptions()).toEqual(["Required"]);
    await shot(page, testInfo, "admins-required");

    // With neither kind chosen, saving is refused.
    for (const name of [AUTHENTICATOR, EMAIL_KIND])
      await page.getByRole("checkbox", { name }).setChecked(false);
    await click(page.getByRole("button", { name: "Save changes" }));
    await expect(page.getByText("Choose at least one kind.")).toBeVisible();
    await page.goto(SYSTEM_SETTINGS);
    await expect(page.getByText("Off for admins and members")).toBeVisible();
  });
});

test("Confirm turning a setting Off asks first, nobody is asked for a code afterwards, and what members set up is kept for when it's turned back on", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const member = await makeMember({ password: true });
  await asSystemAdmin(page, async () => {
    const { restore } = await configure(page, {
      everyone: "Optional",
      kinds: { authenticator: true, email: false },
    });
    try {
      const { page: m, context } = await memberBrowser(browser, page, baseURL!);
      await signIn(context, member.email);
      const { backupCodes } = await setUpFromAccount(m);

      // Off, with someone who has it set up: HQ asks first.
      await page.goto(SYSTEM_SETTINGS);
      await click(
        page
          .getByRole("main")
          .getByRole("link", { name: /Two-step sign-in/ })
          .first(),
      );
      await choose(page, "For everyone", "Off");
      await choose(page, "For admins", "Off");
      await click(page.getByRole("button", { name: "Save changes" }));
      const dialog = page
        .getByRole("alertdialog")
        .or(page.getByRole("dialog"))
        .first();
      await expect(
        dialog.getByRole("heading", {
          name: "Turn off two-step sign-in for everyone?",
        }),
      ).toBeVisible();
      await expect(
        dialog.getByText(
          /^\d+ members? set it up\. HQ stops asking them for a code, and their authenticator app and backup codes stop working\.$/,
        ),
      ).toBeVisible();
      await shot(page, testInfo, "turn-off-confirmation");
      await click(dialog.getByRole("button", { name: "Turn it off" }));
      await expect(dialog).toBeHidden();
      await page.goto(SYSTEM_SETTINGS);
      await expect(page.getByText("Off for admins and members")).toBeVisible();

      // Nobody is asked for a code, and the member's box is gone.
      await context.clearCookies();
      await submitPassword(m, member.email);
      await expectHome(m);
      await m.goto(ACCOUNT);
      await expect(twoStepBox(m)).toHaveCount(0);
      await context.clearCookies();

      // Turned back on: what the member set up is still there.
      await configure(page, {
        everyone: "Required",
        kinds: { authenticator: true, email: false },
      });
      await submitPassword(m, member.email);
      await expect(stepHeading(m)).toBeVisible();
      await expect(setupHeading(m)).toHaveCount(0);
      await useBackupCode(m, backupCodes[0]!);
      await expectHome(m);
      await context.close();
    } finally {
      await restore();
    }
  });
});

test("Confirm a backup code signs a member in once", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const member = await makeMember({ password: true });
  await asSystemAdmin(page, async () => {
    const { restore } = await configure(page, {
      everyone: "Required",
      kinds: { authenticator: true, email: false },
    });
    try {
      const { page: m, context } = await memberBrowser(browser, page, baseURL!);
      await submitPassword(m, member.email);
      const { backupCodes } = await finishAuthenticatorSetup(m);
      await expectHome(m);

      await context.clearCookies();
      await submitPassword(m, member.email);
      await expect(stepHeading(m)).toBeVisible();
      await click(
        m
          .getByRole("link", { name: "Use a backup code" })
          .or(m.getByRole("button", { name: "Use a backup code" })),
      );
      await expect(m.getByLabel("Backup code")).toBeVisible();
      await expect(m.getByLabel("Code", { exact: true })).toHaveCount(0);
      await checkAccessibility(m);
      await m.getByLabel("Backup code").fill(backupCodes[0]!);
      await click(m.getByRole("button", { name: "Verify" }));
      await expectHome(m);

      await context.clearCookies();
      await submitPassword(m, member.email);
      await useBackupCode(m, backupCodes[0]!);
      await expect(
        m.getByText("That code has already been used."),
      ).toBeVisible();
      await expect(m.getByRole("heading", { name: "Home" })).toHaveCount(0);
      await shot(m, testInfo, "backup-code-used");

      // Another backup code still works.
      await m.getByLabel("Backup code").fill(backupCodes[1]!);
      await click(m.getByRole("button", { name: "Verify" }));
      await expectHome(m);
      await context.close();
    } finally {
      await restore();
    }
  });
});

test("Confirm an admin who isn't the system admin gets not found on the system settings and can't change them", async ({
  page,
  context,
}) => {
  const admin = await makeAdminMember();
  try {
    await signIn(context, admin.email);
    for (const path of ["/system", SYSTEM_SETTINGS]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(404);
    }
  } finally {
    await admin.release();
  }
});

test("Confirm the green button's hover color is #196C2E in dark mode and stays #1C8139 in light", async ({
  page,
}, testInfo) => {
  const hover = () =>
    page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--button-primary-hover")
        .trim()
        .toLowerCase(),
    );
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  expect.soft(await hover(), "light").toBe("#1c8139");
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await hover(), "dark").toBe("#196c2e");
  await shot(page, testInfo, "dark-button-hover-color");
});

test("Confirm resting the pointer on Save changes in dark mode leaves no contrast problem", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`${SYSTEM_SETTINGS}/two-step`);
    // Only hovered, never clicked, so no setting changes. Where the device has
    // no pointer to hover with, this checks the resting button.
    await page.getByRole("button", { name: "Save changes" }).hover();
    await checkAccessibility(page);
    await shot(page, testInfo, "dark-save-changes-hover");
  });
});
