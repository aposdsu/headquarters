import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { systemAdmins } from "../../server/db/schema.ts";
import { expect } from "../support/test";
import {
  SEEDED,
  click,
  isPhone,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";
import {
  ACCOUNT,
  BAD_CODE,
  NAME_ERROR,
  SETUP_LINK,
  TEN_WRONG,
  auditAbout,
  confirmIdentity,
  expectEmail,
  expectNoEmailWith,
  linkSentTo,
  mailTo,
  openAccountFromMenu,
  waitForLinkTo,
} from "./system-admin-account-helpers";
import {
  NEW_PASSWORD,
  PASSWORD,
  SYSTEM_ADMINS,
  addDialog,
  adminRow,
  codeAfter,
  confirmDialog,
  expireConfirmation,
  fillConfirmCode,
  madeUpLastName,
  makeAdminWithPassword,
  makeSignInAdmin,
  makeSystemAdmin,
  markConfirmed,
  newAddress,
  openMore,
  passwordIsAccepted,
  rowFor,
  sessionsOf,
  signInAndSetUp,
  signsIn,
  test,
  wrongCodeFor,
} from "./system-admin-passwords-helpers";
import {
  removeSystemAdminRow,
  signInMember,
  signInSystemAdmin,
} from "./system-page-helpers";

// A system admin's Your account page, changing your own email, Forgot password
// on the system admin sign-in, Confirm your identity before changing another
// system admin or your own email, and the emails that tell the others. Every
// test makes its own system admins with fresh emails and removes them, and
// every one runs at phone and desktop width unless it says why not.

needsDatabase();
test.use({ everyTestNeedsEmail: true });

const postDone = (page: Page) =>
  page.waitForResponse((r) => r.request().method() === "POST");

const FORGOT_SENT =
  "If that's a system admin's email, a link is on its way. It works for 1 hour.";
const FORGOT_NOTE =
  "The link sets a new password only. You still enter a code from your authenticator app to sign in. No email? Ask another system admin to reset you from System admins.";
const CONFIRM_WORDS =
  "System admins can change anything in the app, so this needs a code from your authenticator app first.";
const ADD_WORDS =
  "They can turn features on and off, change every setting, and add or remove admins and system admins, you included. You get a setup link to send them yourself. Every system admin gets an email about it.";
const DEAD_LINK =
  /expired|already used|already been used|no longer|can't be used/i;

const setupLinkDialog = (page: Page) =>
  page.getByRole("dialog", { name: "Send them their setup link" });

const addressOf = async (email: string) =>
  (
    await getDb()
      .select()
      .from(systemAdmins)
      .where(eq(systemAdmins.email, email))
  )[0];

// --- Your account ----------------------------------------------------------------------

test("Confirm pressing the name in the menu and choosing Your account opens it at its own address, with Your name and a Sign-in box listing Email, Password, Two-step sign-in and Backup codes, each with its button", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const me = await makeSignInAdmin();
  try {
    await signInAndSetUp(page, me);
    await openAccountFromMenu(page, me.full);
    expect(new URL(page.url()).pathname).toBe(ACCOUNT);

    await expect(
      page.getByText("Your name", { exact: true }).first(),
    ).toBeVisible();
    await expect(page.getByLabel("First name")).toHaveValue(me.first);
    await expect(page.getByLabel("Last name")).toHaveValue(me.last);
    await expect(page.getByRole("button", { name: "Save name" })).toBeVisible();

    await expect(
      page.getByText("Sign-in", { exact: true }).first(),
    ).toBeVisible();
    const email = rowFor(page, me.email).filter({ hasText: "Email" }).first();
    await expect(
      email.getByRole("button", { name: "Change email" }),
    ).toBeVisible();
    await expect(
      rowFor(page, /Changed [A-Z][a-z]{2} \d{1,2}, \d{4}/)
        .first()
        .getByRole("button", { name: "Change password" }),
    ).toBeVisible();
    const twoStep = rowFor(page, "On, with an authenticator app").first();
    await expect(
      twoStep.getByRole("button", { name: "Set up again" }),
    ).toBeVisible();
    await expect(twoStep.getByRole("button", { name: /Turn off/ })).toHaveCount(
      0,
    );
    await expect(
      rowFor(page, "10 of 10 left")
        .first()
        .getByRole("button", { name: "Get new codes" }),
    ).toBeVisible();
    await shot(page, testInfo, "your-account");
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm on a phone the menu drawer lists Your account after Help and before Sign out, and it opens Your account at its own address", async ({
  page,
  context,
}, testInfo) => {
  test.skip(!isPhone(page), "The drawer is the phone's menu");
  const me = await makeSystemAdmin();
  try {
    await signInSystemAdmin(context, me.email);
    await page.goto("/system");
    const drawer = await openMenu(page);
    const item = (name: string) =>
      drawer
        .getByRole("link", { name, exact: true })
        .or(drawer.getByRole("button", { name, exact: true }))
        .first();
    const help = (await item("Help").boundingBox())!.y;
    const account = (await item("Your account").boundingBox())!.y;
    const signOut = (await item("Sign out").boundingBox())!.y;
    expect(account).toBeGreaterThan(help);
    expect(signOut).toBeGreaterThan(account);
    await shot(page, testInfo, "drawer-your-account");
    await click(item("Your account"));
    await expect(page).toHaveURL(/\/system\/account$/);
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm Settings no longer has an Account page: its sub-navigation and phone list hold only the app's settings, and the sign-in rows aren't on it", async ({
  page,
  context,
}, testInfo) => {
  const me = await makeSystemAdmin();
  try {
    await signInSystemAdmin(context, me.email);
    await page.goto("/system/settings");
    await expect(
      page.getByRole("heading", { name: "Settings", level: 1 }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /^Uploads/ }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /^(Your )?account\b/i }),
    ).toHaveCount(0);
    await expect(page.getByText("Sign-in", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Signing in", { exact: true })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Change password" }),
    ).toHaveCount(0);
    await shot(page, testInfo, "settings-has-no-account");
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

// --- Confirm your identity ----------------------------------------------------------------

test("Confirm resetting another system admin asks Confirm your identity first for an authenticator code and never a password, a wrong code or Cancel changes nothing, and the right one leads to the reset, a setup link, emails to them and the other system admins without it, and an audit entry", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  const baseURL = testInfo.project.use.baseURL;
  const me = await makeSignInAdmin();
  const target = await makeSystemAdmin(undefined, {
    firstName: "Sam",
    lastName: madeUpLastName(),
  });
  const third = await makeSystemAdmin(undefined, {
    firstName: "Kim",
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
    await expect(dialog.getByText(CONFIRM_WORDS)).toBeVisible();
    await expect(dialog.getByLabel("6-digit code")).toBeFocused();
    await expect(
      dialog.getByText("From your authenticator app."),
    ).toBeVisible();
    await expect(
      dialog.getByText("You won't be asked again for 15 minutes."),
    ).toBeVisible();
    await expect(dialog.getByLabel(/password/i)).toHaveCount(0);
    await shot(page, testInfo, "confirm-your-identity");

    await click(dialog.getByRole("button", { name: "Confirm" }));
    await expect(dialog.getByText("Enter the 6-digit code.")).toBeVisible();
    await dialog.getByLabel("6-digit code").fill("123");
    await click(dialog.getByRole("button", { name: "Confirm" }));
    await expect(dialog.getByText("Enter all 6 digits.")).toBeVisible();

    const wrong = postDone(page);
    await fillConfirmCode(page, wrongCodeFor(auth.secret));
    await wrong;
    await expect(dialog.getByText(BAD_CODE)).toBeVisible();
    await expect(dialog.getByText(TEN_WRONG)).toBeVisible();
    await shot(page, testInfo, "confirm-your-identity-wrong-code");
    expect(await sessionsOf(target.id)).toBe(1);
    expect((await adminRow(target.id))?.twoFactorEnabled).toBe(true);

    await click(dialog.getByRole("button", { name: "Cancel" }));
    await expect(dialog).toBeHidden();
    expect(await sessionsOf(target.id)).toBe(1);

    await openMore(page, target.fullName!);
    await click(resetItem());
    await confirmIdentity(page, auth.secret, auth.counter);

    const ask = page.getByRole("dialog");
    await expect(
      ask.getByRole("heading", {
        name: `Reset ${target.fullName}'s password and two-step sign-in?`,
      }),
    ).toBeVisible();
    await expect(ask).toContainText(
      "Both stop working and they're signed out everywhere now. You get a setup link to send them, and they can't sign in until they use it.",
    );
    await expect(ask).toContainText(
      "Every system admin gets an email about it.",
    );
    expect(await sessionsOf(target.id)).toBe(1);
    await click(ask.getByRole("button", { name: "Reset sign-in" }));

    await expect(setupLinkDialog(page)).toBeVisible();
    expect(
      (await page.locator("body").innerText()).match(SETUP_LINK)?.[0],
    ).toBeTruthy();
    await shot(page, testInfo, "reset-setup-link");
    await click(setupLinkDialog(page).getByRole("button", { name: "Done" }));
    await expect(rowFor(page, target.fullName!).first()).toContainText(
      "Not set up yet",
    );
    expect(await sessionsOf(target.id)).toBe(0);
    await theirPage.goto("/system");
    await expect(theirPage).toHaveURL(/\/system\/sign-in/);

    await expectEmail(
      target.email,
      "Your APO App system admin sign-in was reset",
      `${me.full}, a system admin, reset your password and two-step sign-in`,
    );
    await expectEmail(
      third.email,
      `${me.full}, a system admin, reset ${target.fullName}'s sign-in`,
    );
    await expectNoEmailWith(me.email, `reset ${target.fullName}'s sign-in`);
    for (const to of [target.email, third.email])
      for (const e of await mailTo(to)) {
        expect(e).not.toContain("/system/set-up/");
        expect(e).not.toContain(PASSWORD);
      }
    expect(
      (await auditAbout(target.id)).some((e) => e.actorName === me.full),
      "an audit entry naming who reset them",
    ).toBe(true);
  } finally {
    await theirs.close();
    await removeSystemAdminRow(me.id);
    await removeSystemAdminRow(target.id);
    await removeSystemAdminRow(third.id);
  }
});

test("Confirm a backup code works for Confirm your identity and a wrong one is refused, then removing another system admin emails them and the others, and once confirmed making a new setup link asks nothing more and stops the old link", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  const baseURL = testInfo.project.use.baseURL;
  const me = await makeSignInAdmin();
  const leaving = await makeSystemAdmin(undefined, {
    firstName: "Lee",
    lastName: madeUpLastName(),
  });
  const third = await makeSystemAdmin(undefined, {
    firstName: "Kim",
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
      dialog
        .getByRole("link", { name: "Use a backup code instead" })
        .or(dialog.getByRole("button", { name: "Use a backup code instead" })),
    );
    await expect(dialog.getByLabel("Backup code")).toBeVisible();
    await expect(dialog.getByLabel("6-digit code")).toHaveCount(0);
    await expect(
      dialog.getByText(
        "One of the codes you saved when you set up two-step sign-in. Each works once.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "confirm-your-identity-backup-code");

    await click(dialog.getByRole("button", { name: "Confirm" }));
    await expect(dialog.getByText("Enter a backup code.")).toBeVisible();
    const wrong = postDone(page);
    await dialog
      .getByLabel("Backup code")
      .fill(
        auth.backupCodes.includes("aaaaa-aaaaa")
          ? "bbbbb-bbbbb"
          : "aaaaa-aaaaa",
      );
    await click(dialog.getByRole("button", { name: "Confirm" }));
    await wrong;
    await expect(
      dialog.getByText(
        "That backup code didn't work. Check it, or use your authenticator app.",
      ),
    ).toBeVisible();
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

    await expectEmail(
      leaving.email,
      "You're no longer a system admin of APO App",
      `${me.full}, a system admin, removed you as a system admin`,
    );
    await expectEmail(
      third.email,
      `${me.full}, a system admin, removed ${leaving.fullName} as a system admin`,
    );
    for (const to of [leaving.email, third.email])
      for (const e of await mailTo(to))
        expect(e).not.toContain("/system/set-up/");
    expect(
      (await auditAbout(leaving.id)).some((e) => e.actorName === me.full),
    ).toBe(true);

    // Confirmed: Add asks nothing, and the setup link is shown to send.
    await click(page.getByRole("button", { name: "Add a system admin" }));
    await expect(confirmDialog(page)).toHaveCount(0);
    await addDialog(page).getByLabel("Email").fill(newcomer);
    await click(
      addDialog(page).getByRole("button", { name: "Add system admin" }),
    );
    const shown = setupLinkDialog(page);
    await expect(shown).toBeVisible();
    const first = (await shown.innerText()).match(SETUP_LINK)?.[0];
    expect(first).toBeTruthy();
    await click(shown.getByRole("button", { name: "Done" }));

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
    await expect(setupLinkDialog(page)).toBeVisible();
    const second = (await page.locator("body").innerText()).match(
      SETUP_LINK,
    )?.[0];
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    await shot(page, testInfo, "new-setup-link");

    const fresh = await browser.newContext({ baseURL });
    try {
      const p = await fresh.newPage();
      await p.goto(new URL(first!).pathname);
      await expect(
        p.getByRole("heading", { name: "This link has expired" }),
      ).toBeVisible();
      await expect(
        p.getByText("Setup links work once, for 7 days."),
      ).toBeVisible();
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
    await removeSystemAdminRow(third.id);
    await getDb().delete(systemAdmins).where(eq(systemAdmins.email, newcomer));
  }
});

test("Confirm adding a system admin asks Confirm your identity first, then opens the Add dialog: a wrong code or Cancel adds nobody, the right code leads to the email field, adding shows the setup link and tells the other system admins without it, and once confirmed Add asks nothing", async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  const me = await makeSignInAdmin();
  const third = await makeSystemAdmin(undefined, {
    firstName: "Kim",
    lastName: madeUpLastName(),
  });
  const first = `new-${madeUpLastName().toLowerCase()}@example.test`;
  const second = `new-${madeUpLastName().toLowerCase()}@example.test`;
  const added = async (email: string) => (await addressOf(email)) !== undefined;
  try {
    const auth = await signInAndSetUp(page, me);
    await page.goto(SYSTEM_ADMINS);

    await click(page.getByRole("button", { name: "Add a system admin" }));
    const dialog = confirmDialog(page);
    await expect(dialog).toBeVisible();
    await expect(addDialog(page)).toHaveCount(0);
    await expect(dialog.getByLabel("6-digit code")).toBeFocused();
    await expect(dialog.getByLabel(/password/i)).toHaveCount(0);
    await shot(page, testInfo, "add-asks-confirm-your-identity");

    const wrong = postDone(page);
    await fillConfirmCode(page, wrongCodeFor(auth.secret));
    await wrong;
    await expect(dialog.getByText(BAD_CODE)).toBeVisible();
    await expect(addDialog(page)).toHaveCount(0);
    await click(dialog.getByRole("button", { name: "Cancel" }));
    await expect(dialog).toBeHidden();
    await expect(addDialog(page)).toHaveCount(0);

    await click(page.getByRole("button", { name: "Add a system admin" }));
    await confirmIdentity(page, auth.secret, auth.counter);
    const add = addDialog(page);
    await expect(add).toBeVisible();
    await expect(confirmDialog(page)).toHaveCount(0);
    await expect(add.getByText(ADD_WORDS)).toBeVisible();

    await click(add.getByRole("button", { name: "Add system admin" }));
    await expect(add.getByText(NAME_ERROR)).toBeVisible();
    await add.getByLabel("Email").fill("not an address");
    await click(add.getByRole("button", { name: "Add system admin" }));
    await expect(add.getByText(NAME_ERROR)).toBeVisible();
    await add.getByLabel("Email").fill(third.email);
    await click(add.getByRole("button", { name: "Add system admin" }));
    await expect(add.getByText("That's already a system admin.")).toBeVisible();
    expect(await added(first)).toBe(false);

    await add.getByLabel("Email").fill(first);
    await click(add.getByRole("button", { name: "Add system admin" }));
    const shown = setupLinkDialog(page);
    await expect(shown).toBeVisible();
    await expect(shown).toContainText(first);
    await shot(page, testInfo, "add-after-confirm");
    await click(shown.getByRole("button", { name: "Done" }));
    await expect(rowFor(page, first).first()).toContainText("Not set up yet");
    const made = await addressOf(first);
    expect(made).toBeTruthy();

    await expectEmail(
      third.email,
      `${me.full}, a system admin, added ${first} as a system admin`,
    );
    for (const e of await mailTo(third.email))
      expect(e).not.toContain("/system/set-up/");
    expect(
      (await auditAbout(made!.id)).some((e) => e.actorName === me.full),
    ).toBe(true);

    // Confirmed in the last 15 minutes: the next Add goes straight to its dialog.
    await click(page.getByRole("button", { name: "Add a system admin" }));
    await expect(confirmDialog(page)).toHaveCount(0);
    await addDialog(page).getByLabel("Email").fill(second);
    await click(
      addDialog(page).getByRole("button", { name: "Add system admin" }),
    );
    await expect(setupLinkDialog(page)).toContainText(second);
    expect(await added(second)).toBe(true);
  } finally {
    await removeSystemAdminRow(me.id);
    await removeSystemAdminRow(third.id);
    await getDb().delete(systemAdmins).where(eq(systemAdmins.email, first));
    await getDb().delete(systemAdmins).where(eq(systemAdmins.email, second));
  }
});

test("Confirm every change to another system admin is refused when the server no longer holds the confirmation the page thought it had: reset, remove, a new setup link and Add change nothing and ask for the code again", async ({
  page,
  context,
  browser,
}, testInfo) => {
  test.skip(
    isPhone(page),
    "A server rule that counts the same at any width; the flows above run at both",
  );
  test.setTimeout(240_000);
  const me = await makeAdminWithPassword();
  const victim = await makeSystemAdmin(undefined, {
    firstName: "Sam",
    lastName: madeUpLastName(),
  });
  const leaving = await makeSystemAdmin(undefined, {
    firstName: "Lee",
    lastName: madeUpLastName(),
  });
  const waiting = await makeSystemAdmin(undefined, { unnamed: true });
  await getDb()
    .update(systemAdmins)
    .set({ twoFactorEnabled: false })
    .where(eq(systemAdmins.id, waiting.id));
  const hoping = `new-${madeUpLastName().toLowerCase()}@example.test`;
  const theirs = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
  });
  // The page believes it is confirmed; the server's 15 minutes have run out.
  const staleThenOpen = async () => {
    await markConfirmed(me.id);
    await page.goto(SYSTEM_ADMINS);
    await expireConfirmation(me.id);
  };
  // Goes on to the action's own button when the page lets it, and expects the
  // server to turn it back to Confirm your identity.
  const goOn = async (button: string) => {
    const dlg = page.getByRole("dialog");
    await expect(dlg).toBeVisible();
    if (!(await confirmDialog(page).isVisible()))
      await click(dlg.getByRole("button", { name: button, exact: true }));
    await expect(confirmDialog(page)).toBeVisible();
    await page.keyboard.press("Escape");
  };
  try {
    await signInSystemAdmin(context, me.email);
    await signInSystemAdmin(theirs, victim.email);

    await staleThenOpen();
    await openMore(page, victim.fullName!);
    await click(
      page.getByRole("menuitem", {
        name: "Reset password and two-step sign-in…",
      }),
    );
    await goOn("Reset sign-in");
    expect(await sessionsOf(victim.id)).toBe(1);
    expect((await adminRow(victim.id))?.twoFactorEnabled).toBe(true);

    await staleThenOpen();
    await openMore(page, leaving.fullName!);
    await click(page.getByRole("menuitem", { name: "Remove system admin…" }));
    await goOn("Remove system admin");
    expect(await adminRow(leaving.id)).toBeTruthy();

    const hash = (await adminRow(waiting.id))!.setupLinkHash;
    await staleThenOpen();
    await click(
      rowFor(page, waiting.email)
        .first()
        .getByRole("button", { name: /^More for / }),
    );
    await click(page.getByRole("menuitem", { name: "Make a new setup link…" }));
    await goOn("Make new link");
    expect((await adminRow(waiting.id))!.setupLinkHash).toBe(hash);

    await staleThenOpen();
    await click(page.getByRole("button", { name: "Add a system admin" }));
    if (!(await confirmDialog(page).isVisible())) {
      await addDialog(page).getByLabel("Email").fill(hoping);
      await click(
        addDialog(page).getByRole("button", { name: "Add system admin" }),
      );
    }
    await expect(confirmDialog(page)).toBeVisible();
    expect(await addressOf(hoping)).toBeUndefined();
  } finally {
    await theirs.close();
    await removeSystemAdminRow(me.id);
    await removeSystemAdminRow(victim.id);
    await removeSystemAdminRow(leaving.id);
    await removeSystemAdminRow(waiting.id);
    await getDb().delete(systemAdmins).where(eq(systemAdmins.email, hoping));
  }
});

// --- Changing your own email -------------------------------------------------------------------

test("Confirm Change email asks Confirm your identity first, refuses an empty, current or another system admin's address under the field with nothing sent, then sends a link to the new address, leaves the email as it is, tells the old address, and shows Changes to while it waits", async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  const me = await makeSignInAdmin();
  const other = await makeSystemAdmin(undefined, {
    firstName: "Sam",
    lastName: madeUpLastName(),
  });
  const fresh = `moved-${madeUpLastName().toLowerCase()}@example.test`;
  try {
    const auth = await signInAndSetUp(page, me);
    await openAccountFromMenu(page, me.full);
    const emailRow = rowFor(page, me.email)
      .filter({ hasText: "Email" })
      .first();
    await click(emailRow.getByRole("button", { name: "Change email" }));

    const confirm = confirmDialog(page);
    await expect(confirm).toBeVisible();
    await expect(confirm.getByLabel(/password/i)).toHaveCount(0);
    const wrong = postDone(page);
    await fillConfirmCode(page, wrongCodeFor(auth.secret));
    await wrong;
    await expect(confirm.getByText(BAD_CODE)).toBeVisible();
    expect((await adminRow(me.id))?.email).toBe(me.email);
    await confirmIdentity(page, auth.secret, auth.counter);

    const dialog = page.getByRole("dialog", { name: "Change email" });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(
        "You sign in with this address. It changes once you open the link we send to the new one, and your old address gets a notice.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "change-email");

    const send = () => click(dialog.getByRole("button", { name: "Send link" }));
    await send();
    await expect(dialog.getByText(NAME_ERROR)).toBeVisible();
    await dialog.getByLabel("New email").fill(me.email);
    await send();
    await expect(dialog.getByText("That's already your email.")).toBeVisible();
    await dialog.getByLabel("New email").fill(other.email);
    await send();
    await expect(
      dialog.getByText("Another system admin uses that email."),
    ).toBeVisible();
    await shot(page, testInfo, "change-email-refused");
    // Other admins being added or removed elsewhere mail every admin, so
    // only what this attempt would send is checked: a link to confirm.
    expect(await linkSentTo(other.email)).toBeUndefined();
    expect(await linkSentTo(me.email)).toBeUndefined();
    // A refused change tells the old address nothing.
    await expectNoEmailWith(me.email, "system admin email is changing");

    await dialog.getByLabel("New email").fill(fresh);
    await send();
    await expect(page.getByText(`Link sent to ${fresh}.`)).toBeVisible();
    await expect(
      page.getByText(
        `Changes to ${fresh} once you open the link we sent there.`,
      ),
    ).toBeVisible();
    await shot(page, testInfo, "change-email-waiting");
    expect((await adminRow(me.id))?.email).toBe(me.email);

    const link = await waitForLinkTo(fresh);
    // The old address is told, and its notice has no link to act on.
    await expect
      .poll(async () => (await mailTo(me.email)).length, {
        message: "a notice to the old address",
      })
      .toBeGreaterThan(0);
    for (const e of await mailTo(me.email)) expect(e).not.toContain(link);
  } finally {
    await removeSystemAdminRow(me.id);
    await removeSystemAdminRow(other.id);
  }
});

test("Confirm opening the link sent to the new address makes it the email the system admin signs in with, an older or used link changes nothing and says so, and the old address stops working", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  const baseURL = testInfo.project.use.baseURL;
  const me = await makeSignInAdmin();
  const a = `moved-a-${madeUpLastName().toLowerCase()}@example.test`;
  const b = `moved-b-${madeUpLastName().toLowerCase()}@example.test`;
  try {
    const auth = await signInAndSetUp(page, me);
    await openAccountFromMenu(page, me.full);
    const changeTo = async (address: string) => {
      await click(
        rowFor(page, "Email")
          .first()
          .getByRole("button", { name: "Change email" }),
      );
      if (await confirmDialog(page).isVisible()) {
        await confirmIdentity(page, auth.secret, auth.counter);
      }
      const dialog = page.getByRole("dialog", { name: "Change email" });
      await dialog.getByLabel("New email").fill(address);
      await click(dialog.getByRole("button", { name: "Send link" }));
      await expect(page.getByText(`Link sent to ${address}.`)).toBeVisible();
    };
    await changeTo(a);
    const linkA = await waitForLinkTo(a);
    // Asking again for another address makes the first link an old one.
    await changeTo(b);
    const linkB = await waitForLinkTo(b);
    expect(linkB).not.toBe(linkA);

    await page.goto(linkA);
    await expect(page.getByText(DEAD_LINK).first()).toBeVisible();
    await shot(page, testInfo, "old-email-link");
    expect((await adminRow(me.id))?.email).toBe(me.email);

    await page.goto(linkB);
    await expect.poll(async () => (await adminRow(me.id))?.email).toBe(b);
    await page.goto(linkB);
    await expect(page.getByText(DEAD_LINK).first()).toBeVisible();
    expect((await adminRow(me.id))?.email).toBe(b);

    expect(await passwordIsAccepted(browser, baseURL, b, me.password)).toBe(
      true,
    );
    expect(
      await passwordIsAccepted(browser, baseURL, me.email, me.password),
    ).toBe(false);
    const next = await codeAfter(auth.secret, auth.counter + 1);
    expect(
      await signsIn(browser, baseURL, b, me.password, { code: next.code }),
    ).toBe(true);
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

const CHANGED = (address: string) => `You sign in with ${address} now.`;

for (const who of ["nobody signed in", "an ordinary member signed in"]) {
  test(`Confirm the emailed new-email link opens its confirmation page for ${who}, in the sign-in layout, not the sign-in page or a 404`, async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const baseURL = testInfo.project.use.baseURL;
    const me = await makeSignInAdmin();
    const address = `moved-${madeUpLastName().toLowerCase()}@example.test`;
    const visitor = await browser.newContext({ baseURL });
    try {
      const auth = await signInAndSetUp(page, me);
      await openAccountFromMenu(page, me.full);
      await click(
        rowFor(page, me.email)
          .filter({ hasText: "Email" })
          .first()
          .getByRole("button", { name: "Change email" }),
      );
      await confirmIdentity(page, auth.secret, auth.counter);
      const dialog = page.getByRole("dialog", { name: "Change email" });
      await dialog.getByLabel("New email").fill(address);
      await click(dialog.getByRole("button", { name: "Send link" }));
      await expect(page.getByText(`Link sent to ${address}.`)).toBeVisible();
      const link = await waitForLinkTo(address);

      if (who !== "nobody signed in") await signInMember(visitor, {});
      const there = await visitor.newPage();
      await there.goto(link);
      await expect(
        there.getByRole("heading", { name: "Email changed" }),
      ).toBeVisible();
      await expect(there.getByText(CHANGED(address))).toBeVisible();
      await expect(there).not.toHaveURL(/\/system\/sign-in/);
      await shot(there, testInfo, "new-email-link-without-sign-in");
      await expect
        .poll(async () => (await adminRow(me.id))?.email)
        .toBe(address);
    } finally {
      await visitor.close();
      await removeSystemAdminRow(me.id);
    }
  });
}

test("Confirm nobody can change another system admin's email: their menu on System admins offers no email change", async ({
  page,
  context,
}, testInfo) => {
  const me = await makeAdminWithPassword();
  const other = await makeSystemAdmin(undefined, {
    firstName: "Sam",
    lastName: madeUpLastName(),
  });
  try {
    await signInSystemAdmin(context, me.email);
    await page.goto(SYSTEM_ADMINS);
    await openMore(page, other.fullName!);
    const items = await page.getByRole("menuitem").allInnerTexts();
    expect(items.length).toBeGreaterThan(0);
    for (const i of items) expect(i).not.toMatch(/email/i);
    await shot(page, testInfo, "no-email-change-for-others");
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: /Change email/ }),
    ).toHaveCount(0);
  } finally {
    await removeSystemAdminRow(me.id);
    await removeSystemAdminRow(other.id);
  }
});

// --- Forgot password -------------------------------------------------------------------------------

test("Confirm Forgot password on the system admin sign-in gives the same answer for any address, emails a system admin a link that sets the password only and signs them out everywhere, and the code from the authenticator app is still asked", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const baseURL = testInfo.project.use.baseURL;
  const me = await makeSignInAdmin();
  // Has a password but hasn't finished two-step setup: uses their setup link.
  const notSetUp = await makeSignInAdmin("Riley");
  const stranger = `nobody-${madeUpLastName().toLowerCase()}@example.test`;
  const hidden = await browser.newContext({ baseURL });
  try {
    const auth = await signInAndSetUp(page, me);
    const there = await hidden.newPage();
    await newAddress(there);

    const ask = async (address: string) => {
      await there.goto("/system/sign-in");
      await click(there.getByRole("link", { name: "Forgot password?" }));
      await expect(
        there.getByRole("heading", { name: "Reset your password" }),
      ).toBeVisible();
      await expect(
        there.getByText("For system admins of APO App."),
      ).toBeVisible();
      await there.getByLabel("Email").fill(address);
      await click(there.getByRole("button", { name: "Email me a link" }));
      await expect(there.getByText(FORGOT_SENT)).toBeVisible();
      await expect(there.getByText(FORGOT_NOTE)).toBeVisible();
      await expect(
        there.getByRole("link", { name: "Back to sign in" }),
      ).toBeVisible();
      return there.getByRole("main").innerText();
    };

    const forStranger = await ask(stranger);
    await shot(there, testInfo, "forgot-password-sent");
    const forMember = await ask(SEEDED.plain);
    const forNotSetUp = await ask(notSetUp.email);
    const forAdmin = await ask(me.email);
    expect(forNotSetUp, "same words for a system admin not set up").toBe(
      forStranger,
    );
    expect(forMember, "same words for a member's address").toBe(forStranger);
    expect(forAdmin, "same words for a system admin's address").toBe(
      forStranger,
    );
    expect(await mailTo(stranger)).toHaveLength(0);
    expect(
      (await mailTo(SEEDED.plain)).filter((e) => e.includes("/system/")),
      "no system admin link goes to a member",
    ).toHaveLength(0);

    const link = await waitForLinkTo(me.email);
    // They were asked first, so anything queued for them is queued by now.
    expect(
      await mailTo(notSetUp.email),
      "no password link goes to a system admin who isn't set up",
    ).toHaveLength(0);
    const mail = (await mailTo(me.email)).find((e) => e.includes(link))!;
    expect(mail).toContain("1 hour");
    expect(mail).not.toContain(me.password);

    await there.goto(link);
    const fresh = there.getByLabel("New password", { exact: true });
    await expect(fresh).toBeVisible();
    // The page sets a password and nothing else: no name, no email, no code.
    await expect(there.getByLabel("First name")).toHaveCount(0);
    await expect(there.getByLabel("Email")).toHaveCount(0);
    const set = there.getByRole("button", { name: /password/i }).last();
    await fresh.fill("short");
    await there.getByLabel("Confirm new password").fill("short");
    await click(set);
    await expect(there.getByText("Use at least 8 characters.")).toBeVisible();
    await fresh.fill(NEW_PASSWORD);
    await there.getByLabel("Confirm new password").fill(NEW_PASSWORD + "x");
    await click(set);
    await expect(
      there.getByText("The two passwords don't match."),
    ).toBeVisible();
    expect(
      await passwordIsAccepted(browser, baseURL, me.email, me.password),
    ).toBe(true);
    await fresh.fill(NEW_PASSWORD);
    await there.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    await click(set);
    await expect(there).toHaveURL(/\/system\/sign-in/);
    await expect(
      there.getByText("Your password is set. Sign in with it now."),
    ).toBeVisible();
    await shot(there, testInfo, "forgot-password-new-password");

    // Signed out everywhere, and the mailbox alone doesn't get anyone in.
    expect(await sessionsOf(me.id)).toBe(0);
    await page.goto("/system");
    await expect(page).toHaveURL(/\/system\/sign-in/);
    expect(
      await passwordIsAccepted(browser, baseURL, me.email, me.password),
    ).toBe(false);
    expect(
      await passwordIsAccepted(browser, baseURL, me.email, NEW_PASSWORD),
    ).toBe(true);
    expect((await adminRow(me.id))?.twoFactorEnabled).toBe(true);
    expect(
      await signsIn(browser, baseURL, me.email, NEW_PASSWORD, {
        code: wrongCodeFor(auth.secret),
      }),
    ).toBe(false);
    const code = await codeAfter(auth.secret, auth.counter);
    expect(
      await signsIn(browser, baseURL, me.email, NEW_PASSWORD, {
        code: code.code,
      }),
    ).toBe(true);

    // The link works once.
    await there.goto(link);
    await there
      .getByLabel("New password", { exact: true })
      .fill(`${NEW_PASSWORD}-again`);
    await there
      .getByLabel("Confirm new password")
      .fill(`${NEW_PASSWORD}-again`);
    await click(there.getByRole("button", { name: /password/i }).last());
    await expect(
      there.getByRole("heading", { name: "This link has expired" }),
    ).toBeVisible();
    await expect(
      there.getByText(
        "Links to set a new password work for 1 hour, and only once.",
      ),
    ).toBeVisible();
    await expect(there.getByLabel("New password", { exact: true })).toHaveCount(
      0,
    );
    expect(
      await passwordIsAccepted(
        browser,
        baseURL,
        me.email,
        `${NEW_PASSWORD}-again`,
      ),
    ).toBe(false);
    expect(
      await passwordIsAccepted(browser, baseURL, me.email, NEW_PASSWORD),
    ).toBe(true);
    expect(await linkSentTo(stranger)).toBeUndefined();
  } finally {
    await hidden.close();
    await removeSystemAdminRow(me.id);
    await removeSystemAdminRow(notSetUp.id);
  }
});

test("Confirm Forgot password asked again and again hits the same limit as signing in for any address, with the same words whether or not it's a system admin's, and sends nothing past the limit", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    isPhone(page),
    "A limit that counts the same at any width; the flow above runs at both",
  );
  test.setTimeout(120_000);
  const me = await makeAdminWithPassword();
  const stranger = `nobody-${madeUpLastName().toLowerCase()}@example.test`;
  const TOO_MANY = "Too many tries. Wait 15 minutes and try again.";
  const tryUntilLimited = async (address: string) => {
    const ctx = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
    });
    try {
      const p = await ctx.newPage();
      await newAddress(p);
      const askInBrowser = async () => {
        await p.goto("/system/sign-in");
        await click(p.getByRole("link", { name: "Forgot password?" }));
        const answered = p.getByText(FORGOT_SENT);
        const refused = p.getByText(TOO_MANY);
        await expect(
          p.getByRole("heading", { name: "Reset your password" }),
        ).toBeVisible();
        await p.getByLabel("Email").fill(address);
        await click(p.getByRole("button", { name: "Email me a link" }));
        await expect(answered.or(refused)).toBeVisible();
        return await refused.isVisible();
      };
      let sent = 0;
      let limited = "";
      if (await askInBrowser()) limited = TOO_MANY;
      else sent++;
      const origin = new URL(String(testInfo.project.use.baseURL)).origin;
      for (let i = 1; i < 12 && !limited; i++) {
        const res = await ctx.request.post(
          "/api/system-auth/request-password-reset",
          {
            headers: { origin },
            data: { email: address, redirectTo: "/system/reset-password" },
          },
        );
        if (res.status() === 429) limited = TOO_MANY;
        else {
          expect(res.ok()).toBe(true);
          sent++;
        }
      }
      // The page shows the same words once the limit is reached.
      if (limited) expect(await askInBrowser()).toBe(true);
      return { sent, limited };
    } finally {
      await ctx.close();
    }
  };
  try {
    const known = await tryUntilLimited(me.email);
    const unknown = await tryUntilLimited(stranger);
    expect(known.limited).toBe(TOO_MANY);
    expect(unknown.limited).toBe(TOO_MANY);
    expect(
      known.sent,
      "the limit starts at the same try for a system admin",
    ).toBe(unknown.sent);
    expect(known.sent).toBeLessThanOrEqual(10);
    expect((await mailTo(me.email)).length).toBeLessThanOrEqual(known.sent);
    expect(await mailTo(stranger)).toHaveLength(0);
  } finally {
    await removeSystemAdminRow(me.id);
  }
});
