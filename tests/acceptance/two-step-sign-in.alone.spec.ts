import type { Browser, Page, Route } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { symmetricEncrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { accounts, rateLimits, twoFactors } from "../../server/db/schema.ts";
import { switchOn } from "../support/switches";
import { signIn } from "../support/auth";
import { checkAccessibility, expect, test } from "../support/test";
import { setAccess } from "../support/google-accounts";
import {
  connectGoogle,
  expectHome,
  throughGoogle,
} from "./google-sign-in-helpers";
import { asSystemAdmin } from "./system-page-helpers";
import { connectSending } from "./sending-account-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";
import {
  ACCOUNT,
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
  mistypedBackupCode,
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
import {
  createAccountButton,
  expectStep,
  invitePerson,
  openLink,
  test as onboardingTest,
  passwordField,
} from "./onboarding-helpers";
import {
  expectResetDialog,
  makeResetter,
  makeTarget,
  openResetDialog,
  turnOnTwoStep,
} from "./two-step-reset-helpers";

// Two-step sign-in for admins and members: the system admin's two settings
// (Off, Optional or Required, for admins and for everyone) under /system/settings,
// the setup and code screens at sign-in, and Settings > Account. The switch-off
// half is in two-step-sign-in.switches-off.spec.ts.
//
// These are the tests that save the two settings. "Required for everyone" sends
// every signed-in member to the sign-in page, so this file runs apart from all
// other specs. Tests that only read the settings are in two-step-sign-in.spec.ts.
//
// Every test signs in as a system admin of its own (asSystemAdmin), and puts the settings back to Off for admins and for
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

// A code is emailed only while HQ can send, which some tests here stop.
test.beforeEach(async () => {
  if (process.env.DATABASE_URL) await connectSending();
});
test.afterEach(async () => {
  if (process.env.DATABASE_URL) await connectSending();
});

const SIGN_IN = "Sign in to APO App";
const APP_STEP = "Enter the 6-digit code from your authenticator app.";
const BAD_CODE = "That code didn't work. Try the newest code in the app.";
// A used backup code and a mistyped one can't be told apart, so both get this.
const BAD_BACKUP_CODE =
  "That code didn't work. Check it, or try another one: each works once.";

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
      // Email works, so nothing warns that a code may not come.
      await expect(m.getByText(/A code may not come/)).toHaveCount(0);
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
  test.skip(
    !switchOn("google-sign-in"),
    "Google sign-in is switched off in this run.",
  );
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
          `You'll sign in with only your password${switchOn("google-sign-in") ? " or Google" : ""}. Your authenticator app and backup codes stop working.`,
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
          /^\d+ members? set it up\. HQ stops asking them for a code\. What they set up is kept, in case you turn it back on\.$/,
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

      // Turning it back on says those who set it up will be asked again.
      await page.goto(SYSTEM_SETTINGS);
      await click(
        page
          .getByRole("main")
          .getByRole("link", { name: /Two-step sign-in/ })
          .first(),
      );
      await choose(page, "For everyone", "Optional");
      await choose(page, "For admins", "Optional");
      await click(page.getByRole("button", { name: "Save changes" }));
      await expect(
        dialog.getByRole("heading", {
          name: "Turn on two-step sign-in for everyone?",
        }),
      ).toBeVisible();
      await expect(
        dialog.getByText(
          /^(\d+ members|1 member) set it up before, so HQ asks them for a code again when they sign in\. Anyone without their app can use a backup code or have it reset\.$/,
        ),
      ).toBeVisible();
      await click(dialog.getByRole("button", { name: "Turn it on" }));
      await expect(dialog).toBeHidden();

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

test("Confirm a backup code signs a member in once, and a mistyped or used one gets the same answer", async ({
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
      await m.getByLabel("Backup code").fill(mistypedBackupCode(backupCodes));
      await click(m.getByRole("button", { name: "Verify" }));
      await expect(m.getByText(BAD_BACKUP_CODE)).toBeVisible();
      await expect(m.getByRole("heading", { name: "Home" })).toHaveCount(0);
      await shot(m, testInfo, "backup-code-mistyped");

      // The right one still works after that.
      await m.getByLabel("Backup code").fill(backupCodes[0]!);
      await click(m.getByRole("button", { name: "Verify" }));
      await expectHome(m);

      await context.clearCookies();
      await submitPassword(m, member.email);
      await useBackupCode(m, backupCodes[0]!);
      await expect(m.getByText(BAD_BACKUP_CODE)).toBeVisible();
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

test("Confirm requiring two-step sign-in for everyone warns who has to set it up, and a signed-in member without it signs in again and sets it up", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const member = await makeMember({ password: true });
  await asSystemAdmin(page, async () => {
    // Optional asks nothing, and gives the way to put the settings back.
    const { restore } = await configure(page, {
      everyone: "Optional",
      kinds: { authenticator: true, email: false },
    });
    try {
      const { page: m, context } = await memberBrowser(browser, page, baseURL!);
      await signIn(context, member.email);
      await m.goto("/");
      await expectHome(m);

      await page.goto(SYSTEM_SETTINGS);
      await click(
        page
          .getByRole("main")
          .getByRole("link", { name: /Two-step sign-in/ })
          .first(),
      );
      await choose(page, "For everyone", "Required");
      await choose(page, "For admins", "Required");
      await click(page.getByRole("button", { name: "Save changes" }));
      const dialog = page
        .getByRole("alertdialog")
        .or(page.getByRole("dialog"))
        .first();
      await expect(
        dialog.getByRole("heading", {
          name: "Require two-step sign-in for everyone?",
        }),
      ).toBeVisible();
      await expect(
        dialog.getByText(
          /^(\d+ members haven't|1 member hasn't) set it up\. They have to before they can use HQ again\.$/,
        ),
      ).toBeVisible();
      await shot(page, testInfo, "require-confirmation");
      await click(dialog.getByRole("button", { name: "Require it" }));
      await expect(dialog).toBeHidden();

      // Their next page is the sign-in page.
      await m.goto("/events");
      await expect(m.getByRole("heading", { name: SIGN_IN })).toBeVisible();
      await submitPassword(m, member.email);
      await expect(setupHeading(m)).toBeVisible();
      await context.close();
    } finally {
      await restore();
    }
  });
});

// Walks onboarding, so it holds the lock that keeps a test that adds an
// onboarding question from running beside it.
onboardingTest(
  "Confirm when two-step sign-in is required, an invited person who makes their password sets it up without signing in again, then starts onboarding",
  async ({ page, browser, baseURL }, testInfo) => {
    await asSystemAdmin(page, async () => {
      const { restore } = await configure(page, {
        everyone: "Required",
        kinds: { authenticator: true, email: false },
      });
      try {
        const invited = await invitePerson();
        const { page: m, context } = await memberBrowser(
          browser,
          page,
          baseURL!,
        );
        await openLink(m, invited.link);
        await passwordField(m).fill(PASSWORD);
        await click(createAccountButton(m));

        await expect(m).toHaveURL(/\/two-step\/setup$/);
        await expect(setupHeading(m)).toBeVisible();
        await shot(m, testInfo, "invited-setup");
        // Enters the code, then saves the backup codes.
        await finishAuthenticatorSetup(m);
        await expectStep(m, "about");
        await context.close();
      } finally {
        await restore();
      }
    });
  },
);

test("Confirm the code step tells a member who lost their phone and backup codes who can reset it", async ({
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
      await setUpFromAccount(m);
      await context.clearCookies();
      await submitPassword(m, member.email);
      await expect(stepHeading(m)).toBeVisible();
      await expect(
        m.getByText(
          "Lost your phone and your backup codes? Ask an officer to reset your two-step sign-in. If the officer can't, ask the system admin.",
        ),
      ).toBeVisible();
      await shot(m, testInfo, "lost-phone-help");
      await context.close();
    } finally {
      await restore();
    }
  });
});

test("Confirm when two-step sign-in is required, the reset dialog says they set it up again the next time they sign in", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const officer = await makeResetter();
  await turnOnTwoStep(officer.accountId);
  const target = await makeTarget();
  await asSystemAdmin(page, async () => {
    const { restore } = await configure(page, {
      everyone: "Required",
      kinds: { authenticator: true, email: false },
    });
    try {
      const { page: m, context } = await memberBrowser(browser, page, baseURL!);
      await signIn(context, officer.email);
      await m.goto(`/members/${target.id}`);
      await openResetDialog(m);
      await expectResetDialog(
        m,
        target.name,
        "Pat",
        "They set it up again the next time they sign in.",
      );
      await shot(m, testInfo, "reset-two-step-required");
      await context.close();
    } finally {
      await restore();
    }
  });
});

test("Confirm the code step offers someone with an authenticator app no emailed code for 24 hours after an officer changes their sign-in email", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const member = await makeMember({ password: true });
  await asSystemAdmin(page, async () => {
    const { restore } = await configure(page, {
      everyone: "Optional",
      kinds: { authenticator: true, email: true },
    });
    try {
      const { page: m, context } = await memberBrowser(browser, page, baseURL!);
      await signIn(context, member.email);
      await setUpFromAccount(m);
      const emailMe = m
        .getByRole("button", { name: "Email me a code" })
        .or(m.getByRole("link", { name: "Email me a code" }));
      await context.clearCookies();
      await submitPassword(m, member.email);
      await expect(stepHeading(m)).toBeVisible();
      await expect(emailMe).toBeVisible();

      await getDb()
        .update(accounts)
        .set({ emailChangedByOfficerAt: new Date(Date.now() - 60 * 60 * 1000) })
        .where(eq(accounts.id, member.userId));
      await context.clearCookies();
      await submitPassword(m, member.email);
      await expect(stepHeading(m)).toBeVisible();
      await expect(m.getByText(APP_STEP)).toBeVisible();
      await expect(emailMe).toHaveCount(0);
      await shot(m, testInfo, "no-emailed-code-after-email-change");
      await context.close();
    } finally {
      await restore();
    }
  });
});

/**
 * A member with an authenticator app, at the code step, where an emailed code is
 * allowed too. `run` gets their page.
 */
async function atCodeStep(
  page: Page,
  browser: Browser,
  baseURL: string,
  run: (m: Page) => Promise<void>,
) {
  const member = await makeMember({ password: true });
  await asSystemAdmin(page, async () => {
    const { restore } = await configure(page, {
      everyone: "Optional",
      kinds: { authenticator: true, email: true },
    });
    try {
      const { page: m, context } = await memberBrowser(browser, page, baseURL);
      await signIn(context, member.email);
      await setUpFromAccount(m);
      await context.clearCookies();
      await submitPassword(m, member.email);
      await expect(stepHeading(m)).toBeVisible();
      await run(m);
      await context.close();
    } finally {
      await restore();
    }
  });
}

const SEND_CODE = "**/api/auth/two-factor/send-otp";
const askByEmail = (m: Page) =>
  m
    .getByRole("button", { name: "Email me a code" })
    .or(m.getByRole("link", { name: "Email me a code" }));
const codeField = (m: Page) => m.getByLabel("Code", { exact: true });
/** The status holding these words; a page can have others. */
const statusSaying = (m: Page, words: RegExp) =>
  m.getByRole("status").filter({ hasText: words });

/** Presses "Email me a code" the way a keyboard user does. */
async function askByKeyboard(m: Page) {
  await askByEmail(m).focus();
  await expect(askByEmail(m)).toBeFocused();
  await m.keyboard.press("Enter");
}

test("Confirm choosing Email me a code says the code is being sent until it has been", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  await atCodeStep(page, browser, baseURL!, async (m) => {
    let send = () => {};
    const held = new Promise<void>((resolve) => (send = resolve));
    await m.route(SEND_CODE, async (route) => {
      await held;
      await route.continue();
    });
    const emailed = m.getByText(/^We emailed a 6-digit code to /);

    await askByKeyboard(m);
    const sending = statusSaying(m, /^Sending a code to \w•+@example\.test…$/);
    await expect(sending).toBeVisible();
    await expect(codeField(m)).toBeFocused();
    await expect(emailed).toHaveCount(0);
    await shot(m, testInfo, "email-code-sending");
    // Held on to, so the news is read out: the same status changes its words.
    const line = (await sending.elementHandle())!;

    send();
    await expect(emailed).toBeVisible();
    await expect(m.getByText(/^Sending a code to /)).toHaveCount(0);
    await expect
      .poll(() => line.textContent())
      .toMatch(/^We emailed a 6-digit code to /);
    await expect(codeField(m)).toBeFocused();
  });
});

test("Confirm when the code can't be emailed, the step goes back to the authenticator app's code and says why", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  await atCodeStep(page, browser, baseURL!, async (m) => {
    const failures = [
      // No answer at all.
      {
        fail: (route: Route) => route.abort("failed"),
        says: "Couldn't send the code. Check your connection and try again.",
      },
      // HQ answers with an error.
      {
        fail: (route: Route) =>
          route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ message: "failed" }),
          }),
        says: "Couldn't send the code. Try again.",
      },
    ];
    for (const { fail, says } of failures) {
      await m.unroute(SEND_CODE);
      await m.route(SEND_CODE, fail);
      await click(askByEmail(m));
      await expect(m.getByText(says, { exact: true })).toBeVisible();
      await expect(m.getByText(APP_STEP)).toBeVisible();
      await expect(codeField(m)).toBeFocused();
      await expect(askByEmail(m)).toBeVisible();
      await expect(m.getByText(/^We emailed /)).toHaveCount(0);
    }
    await shot(m, testInfo, "email-code-not-sent");
  });
});

test("Confirm when email is the only way in and the code can't be sent, the step stays and offers to email one straight away", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const member = await makeMember({ password: true });
  await asSystemAdmin(page, async () => {
    const { restore } = await configure(page, {
      everyone: "Required",
      kinds: { authenticator: false, email: true },
    });
    try {
      const { page: m, context } = await memberBrowser(browser, page, baseURL!);
      await submitPassword(m, member.email);
      await expect(setupHeading(m)).toBeVisible();
      await expect(
        statusSaying(
          m,
          /^Enter the 6-digit code we emailed to \w•+@example\.test\.$/,
        ),
      ).toBeVisible();
      await enterCode(m, await emailedCode(member.email));
      await saveBackupCodes(m);
      await expectHome(m);

      await context.clearCookies();
      await m.route(SEND_CODE, (route) => route.abort("failed"));
      await submitPassword(m, member.email);
      await expect(stepHeading(m)).toBeVisible();
      const failed = m.getByText(
        "Couldn't send the code. Check your connection and try again.",
      );
      // The code is asked for at once, or from the link.
      await expect(failed.or(askByEmail(m)).first()).toBeVisible();
      if (!(await failed.isVisible())) await click(askByEmail(m));
      await expect(failed).toBeVisible();
      await expect(stepHeading(m)).toBeVisible();
      await expect(
        m.getByText(/^We'll email a 6-digit code to \w•+@example\.test\.$/),
      ).toBeVisible();
      await expect(m.getByText(/^We emailed /)).toHaveCount(0);
      await shot(m, testInfo, "email-only-code-not-sent");

      await m.unroute(SEND_CODE);
      await askByKeyboard(m);
      await expect(
        statusSaying(m, /^We emailed a 6-digit code to /),
      ).toBeVisible();
      // The wait takes the button's place, so focus moves on to the field.
      await expect(m.getByText(/^Send another code in \d:\d\d$/)).toBeVisible();
      await expect(askByEmail(m)).toHaveCount(0);
      await expect(codeField(m)).toBeFocused();
      await context.close();
    } finally {
      await restore();
    }
  });
});

test("Confirm turning two-step sign-in off for members says admins are still asked, and doing that while requiring it for admins asks about both at once", async ({
  page,
  browser,
  baseURL,
}) => {
  const admin = await makeAdminMember();
  const member = await makeMember({ password: true });
  try {
    await asSystemAdmin(page, async () => {
      const { restore } = await configure(page, {
        everyone: "Optional",
        kinds: { authenticator: true, email: false },
      });
      try {
        const { page: m, context } = await memberBrowser(
          browser,
          page,
          baseURL!,
        );
        await signIn(context, member.email);
        await setUpFromAccount(m);
        await context.close();

        await page.goto(SYSTEM_SETTINGS);
        await click(
          page
            .getByRole("main")
            .getByRole("link", { name: /Two-step sign-in/ })
            .first(),
        );
        const dialog = page
          .getByRole("alertdialog")
          .or(page.getByRole("dialog"))
          .first();
        const save = page.getByRole("button", { name: "Save changes" });

        await choose(page, "For everyone", "Off");
        await click(save);
        await expect(
          dialog.getByRole("heading", {
            name: "Turn off two-step sign-in for members?",
          }),
        ).toBeVisible();
        await expect(
          dialog.getByText(/Admins are still asked for theirs\.$/),
        ).toBeVisible();
        await click(dialog.getByRole("button", { name: "Cancel" }));
        await expect(dialog).toBeHidden();

        await choose(page, "For admins", "Required");
        await click(save);
        await expect(
          dialog.getByRole("heading", { name: "Change two-step sign-in?" }),
        ).toBeVisible();
        await expect(
          dialog.getByRole("button", { name: "Save changes" }),
        ).toBeVisible();
        await click(dialog.getByRole("button", { name: "Cancel" }));
        await expect(dialog).toBeHidden();
      } finally {
        await restore();
      }
    });
  } finally {
    await admin.release();
  }
});

test("Confirm asking for an emailed code after the code step has run out says to sign in again", async ({
  page,
  browser,
  baseURL,
}) => {
  await atCodeStep(page, browser, baseURL!, async (m) => {
    await m.route(SEND_CODE, (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ message: "expired" }),
      }),
    );
    await click(askByEmail(m));
    await expect(
      m.getByText(
        "Your sign-in timed out. Sign in again, then enter your code.",
        {
          exact: true,
        },
      ),
    ).toBeVisible();
    await expect(stepHeading(m)).toBeFocused();
    await expect(m.getByText(/Couldn't send the code/)).toHaveCount(0);
    await click(
      m
        .getByRole("button", { name: "Back to sign in" })
        .or(m.getByRole("link", { name: "Back to sign in" })),
    );
    await expect(m.getByRole("heading", { name: SIGN_IN })).toBeVisible();
  });
});

test("Confirm a code the app couldn't check says to try again, one with no answer says to check the connection, and the step stays", async ({
  page,
  browser,
  baseURL,
}) => {
  await atCodeStep(page, browser, baseURL!, async (m) => {
    const check = "**/api/auth/two-factor/verify-totp";
    const code = m.getByLabel("Code", { exact: true });

    await m.route(check, (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ message: "Internal Server Error" }),
      }),
    );
    await code.fill("123456");
    await click(m.getByRole("button", { name: "Verify" }));
    await expect(
      m.getByText("Couldn't check the code. Try again.", { exact: true }),
    ).toBeVisible();
    await expect(m.getByText(BAD_CODE)).toHaveCount(0);
    await expect(stepHeading(m)).toBeVisible();

    await m.unroute(check);
    await m.route(check, (route) => route.abort());
    await code.fill("123456");
    await click(m.getByRole("button", { name: "Verify" }));
    await expect(
      m.getByText(
        "Couldn't check the code. Check your connection and try again.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(stepHeading(m)).toBeVisible();
  });
});

test("Confirm when the step can't load for no answer, it says to check the connection, Try again loads it again and Back to sign in is under it", async ({
  page,
  browser,
  baseURL,
}) => {
  const member = await makeMember({ password: true });
  await asSystemAdmin(page, async () => {
    const { restore } = await configure(page, {
      everyone: "Optional",
      kinds: { authenticator: true, email: true },
    });
    try {
      const { page: m, context } = await memberBrowser(browser, page, baseURL!);
      await signIn(context, member.email);
      await setUpFromAccount(m);
      await context.clearCookies();
      const challenge = "**/api/auth/two-step/challenge";
      await m.route(challenge, (route) => route.abort());
      await submitPassword(m, member.email);
      await expect(
        m.getByText(
          "Couldn't load two-step sign-in. Check your connection and try again.",
          { exact: true },
        ),
      ).toBeVisible();
      const again = m.getByRole("button", { name: "Try again" });
      const back = m
        .getByRole("button", { name: "Back to sign in" })
        .or(m.getByRole("link", { name: "Back to sign in" }));
      await expect(again).toBeVisible();
      await expect(back).toBeVisible();
      const [a, b] = [await again.boundingBox(), await back.boundingBox()];
      expect(b!.y).toBeGreaterThan(a!.y);

      await m.unroute(challenge);
      await click(again);
      await expect(stepHeading(m)).toBeVisible();
      await expect(m.getByText(APP_STEP)).toBeVisible();
      await context.close();
    } finally {
      await restore();
    }
  });
});

test("Confirm after 5 wrong codes the step ends with a danger flash, a Back to sign in link and focus on the heading", async ({
  page,
  browser,
  baseURL,
}) => {
  await atCodeStep(page, browser, baseURL!, async (m) => {
    const wrong = ["000000", "111111", "000000", "111111", "000000"];
    for (const code of wrong) {
      await enterCode(m, code);
      if (code !== wrong[wrong.length - 1]) {
        await expect(m.getByText(BAD_CODE)).toBeVisible();
      }
    }
    await expect(
      m.getByText(
        "Too many wrong codes. Sign in again, then enter your code.",
        {
          exact: true,
        },
      ),
    ).toBeVisible();
    await expect(stepHeading(m)).toBeFocused();
    await expect(m.getByLabel("Code", { exact: true })).toHaveCount(0);
    await click(
      m
        .getByRole("button", { name: "Back to sign in" })
        .or(m.getByRole("link", { name: "Back to sign in" })),
    );
    await expect(m.getByRole("heading", { name: SIGN_IN })).toBeVisible();
  });
});

// ---- the day's codes by email, used up --------------------------------------

const CODES_TODAY = "You've reached today's limit for codes by email.";

async function accountIdOf(email: string) {
  const [account] = await getDb()
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.email, email));
  return account!.id;
}

/** As if HQ had emailed this account all the codes a day allows. */
async function useUpCodes(accountId: string) {
  const count = { count: 20, lastRequest: Date.now() };
  await getDb()
    .insert(rateLimits)
    .values({
      id: randomUUID(),
      key: `emailed-code-today|${accountId}`,
      ...count,
    })
    .onConflictDoUpdate({ target: rateLimits.key, set: count });
}

/** As if every one of the account's backup codes had been used. */
async function spendBackupCodes(accountId: string) {
  await getDb()
    .update(twoFactors)
    .set({
      backupCodes: await symmetricEncrypt({
        key: process.env.BETTER_AUTH_SECRET!,
        data: "[]",
      }),
    })
    .where(eq(twoFactors.userId, accountId));
}

test("Confirm with the day's emailed codes used up, someone with an authenticator app and backup codes is told to use those, back at the app's code", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const member = await makeMember({ password: true });
  await asSystemAdmin(page, async () => {
    const { restore } = await configure(page, {
      everyone: "Optional",
      kinds: { authenticator: true, email: true },
    });
    try {
      const { page: m, context } = await memberBrowser(browser, page, baseURL!);
      await signIn(context, member.email);
      await setUpFromAccount(m);
      await useUpCodes(await accountIdOf(member.email));
      await context.clearCookies();
      await submitPassword(m, member.email);
      await expect(stepHeading(m)).toBeVisible();

      await click(askByEmail(m));
      await expect(
        m.getByText(
          `${CODES_TODAY} Use your authenticator app or a backup code.`,
        ),
      ).toBeVisible();
      await expect(
        m.getByText("Enter the 6-digit code from your authenticator app."),
      ).toBeVisible();
      await expect(codeField(m)).toBeVisible();
      await shot(m, testInfo, "codes-used-up-with-the-app");
      await context.close();
    } finally {
      await restore();
    }
  });
});

test("Confirm with the day's emailed codes used up and email the only way in, the step offers setting a new password, with the email filled in", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const member = await makeMember({ password: true });
  await asSystemAdmin(page, async () => {
    const { restore } = await configure(page, {
      everyone: "Required",
      kinds: { authenticator: false, email: true },
    });
    try {
      const { page: m, context } = await memberBrowser(browser, page, baseURL!);
      await submitPassword(m, member.email);
      await expect(setupHeading(m)).toBeVisible();
      await enterCode(m, await emailedCode(member.email));
      await saveBackupCodes(m);
      await expectHome(m);

      const accountId = await accountIdOf(member.email);
      await spendBackupCodes(accountId);
      await useUpCodes(accountId);
      await context.clearCookies();
      await submitPassword(m, member.email);
      await expect(stepHeading(m)).toBeVisible();

      const said = m.getByText(
        `${CODES_TODAY} Set a new password to sign in today, or try again tomorrow.`,
      );
      // The code is asked for at once, or from the link.
      await expect(said.or(askByEmail(m)).first()).toBeVisible();
      if (!(await said.isVisible())) await click(askByEmail(m));
      await expect(said).toBeVisible();
      await expect(stepHeading(m)).toBeVisible();
      await shot(m, testInfo, "codes-used-up-email-only");

      await click(m.getByRole("link", { name: "Set a new password" }));
      await expect(m).toHaveURL(/\/forgot-password/);
      await expect(m.getByLabel("Email")).toHaveValue(member.email);
      for (const form of [member.email, encodeURIComponent(member.email)])
        expect(m.url()).not.toContain(form);
      await context.close();
    } finally {
      await restore();
    }
  });
});

test("Confirm going back to the sign-in page from the code step leaves Forgot password empty", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  await atCodeStep(page, browser, baseURL!, async (m) => {
    await m.goBack();
    await click(m.getByRole("link", { name: "Forgot password?" }));
    await expect(m).toHaveURL(/\/forgot-password/);
    await expect(m.getByLabel("Email")).toHaveValue("");
    await shot(m, testInfo, "forgot-password-after-leaving-the-code-step");
  });
});

// ---- while HQ can't send email ----------------------------------------------

/** Google ended HQ's access to the sending account, so no code can go. */
const stopEmail = () => setAccess(getDb(), "sending", { brokenAt: new Date() });

const NOT_COMING = /A code may not come/;
const ASK_AN_OFFICER =
  "A code may not come. Try again later, or ask an officer for help.";
const IF_IT_COMES =
  /^If a code comes to \w•+@example\.test, it works for 10 minutes\.$/;

/** The warning that HQ can't send, with this second line, and no code claimed as sent. */
async function expectCantSend(m: Page, second: string) {
  const flash = m
    .getByRole("status")
    .filter({ hasText: "HQ can't send email right now." });
  await expect(flash.getByText(second, { exact: true })).toBeVisible();
  await expect(m.getByText(IF_IT_COMES)).toBeVisible();
  await expect(m.getByText(/we emailed/i)).toHaveCount(0);
}

/** At the code step, has an emailed code asked for, if it isn't already. */
async function askForCode(m: Page) {
  const asked = m.getByText(IF_IT_COMES);
  await expect(asked.or(askByEmail(m)).first()).toBeVisible();
  if (!(await asked.isVisible())) await click(askByEmail(m));
}

test("Confirm while HQ can't send email, the code step warns that a code may not come and names only the ways in they have, only after the right password, and a code that does come still works", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const member = await makeMember({ password: true });
  await asSystemAdmin(page, async () => {
    const { restore } = await configure(page, {
      everyone: "Optional",
      kinds: { authenticator: true, email: true },
    });
    try {
      const { page: m, context } = await memberBrowser(browser, page, baseURL!);
      await signIn(context, member.email);
      await setUpFromAccount(m);
      await stopEmail();

      await context.clearCookies();
      await submitPassword(m, member.email, `${PASSWORD}-wrong`);
      await expect(m.getByText("Incorrect email or password.")).toBeVisible();
      await expect(stepHeading(m)).toHaveCount(0);
      await expect(m.getByText(NOT_COMING)).toHaveCount(0);

      await submitPassword(m, member.email);
      await expect(stepHeading(m)).toBeVisible();
      const before = await emailedCodeCount(member.email);
      await askForCode(m);
      await expectCantSend(
        m,
        "A code may not come. Use your authenticator app or a backup code.",
      );
      await checkAccessibility(m);
      await shot(m, testInfo, "code-may-not-come");
      await enterCode(m, await emailedCode(member.email, before));
      await expectHome(m);

      // With every backup code used, only the app is named.
      await spendBackupCodes(member.userId);
      await context.clearCookies();
      await submitPassword(m, member.email);
      await expect(stepHeading(m)).toBeVisible();
      await askForCode(m);
      await expectCantSend(
        m,
        "A code may not come. Use your authenticator app.",
      );
      await context.close();
    } finally {
      await restore();
    }
  });
});

test("Confirm while HQ can't send email and codes by email are the only kind, setup at sign-in says to ask an officer, and the code step names backup codes only while some are left", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const member = await makeMember({ password: true });
  await asSystemAdmin(page, async () => {
    const { restore } = await configure(page, {
      everyone: "Required",
      kinds: { authenticator: false, email: true },
    });
    try {
      await stopEmail();
      const { page: m, context } = await memberBrowser(browser, page, baseURL!);
      await submitPassword(m, member.email);
      await expect(setupHeading(m)).toBeVisible();
      await expectCantSend(m, ASK_AN_OFFICER);
      await shot(m, testInfo, "setup-code-may-not-come");
      await enterCode(m, await emailedCode(member.email));
      await saveBackupCodes(m);
      await expectHome(m);

      await context.clearCookies();
      await submitPassword(m, member.email);
      await expect(stepHeading(m)).toBeVisible();
      await askForCode(m);
      await expectCantSend(m, "A code may not come. Use a backup code.");

      await spendBackupCodes(member.userId);
      await context.clearCookies();
      await submitPassword(m, member.email);
      await expect(stepHeading(m)).toBeVisible();
      await askForCode(m);
      await expectCantSend(m, ASK_AN_OFFICER);
      await shot(m, testInfo, "email-only-code-may-not-come");
      await context.close();
    } finally {
      await restore();
    }
  });
});

test("Confirm while HQ can't send email, setting up codes by email in Settings says a code may not come and to ask an officer", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const member = await makeMember({ password: true });
  await asSystemAdmin(page, async () => {
    const { restore } = await configure(page, {
      everyone: "Optional",
      kinds: { authenticator: false, email: true },
    });
    try {
      await stopEmail();
      const { page: m, context } = await memberBrowser(browser, page, baseURL!);
      await signIn(context, member.email);
      await m.goto(ACCOUNT);
      await click(
        twoStepBox(m).getByRole("button", { name: "Set up two-step sign-in" }),
      );
      // A dialog may ask for the password first.
      const password = m.getByLabel("Password", { exact: true });
      await expect(codeField(m).or(password)).toBeVisible();
      if (await password.isVisible()) {
        await password.fill(PASSWORD);
        await click(
          m
            .getByRole("dialog")
            .getByRole("button", { name: /^(Continue|Set up)/ }),
        );
      }
      await expect(codeField(m)).toBeVisible();
      await expectCantSend(m, ASK_AN_OFFICER);
      await shot(m, testInfo, "account-setup-code-may-not-come");
      await enterCode(m, await emailedCode(member.email));
      await saveBackupCodes(m);
      await expect(
        twoStepBox(m).getByText("On", { exact: true }),
      ).toBeVisible();
      await context.close();
    } finally {
      await restore();
    }
  });
});
