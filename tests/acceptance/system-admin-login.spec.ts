import { createHmac, randomUUID } from "node:crypto";
import type { BrowserContext, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { createAccount } from "../../server/accounts.ts";
import { signIn } from "../support/auth";
import { checkAccessibility, expect, test as base } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  members,
  systemAdminSessions,
  systemAdminSignInMethods,
  systemAdmins,
} from "../../server/db/schema.ts";
import { SEEDED, click, expectMenuOrder, isPhone, shot } from "./shell-helpers";
import { makeSystemAdmin, signInSystemAdmin } from "./system-page-helpers";
import { mistypedBackupCode } from "./two-step-sign-in-helpers";

// The system admin's own login at /system/sign-in, with its required two-step
// sign-in, and the pages under /system.
//
// Assumptions the build must meet:
// - Each test makes a system admin of its own, with a fresh email, a password
//   and nothing set up, and takes it away again, so tests here run side by side.
// - The system admin's pages are /system (title "System"), /system/feature-switches
//   ("Feature switches"), /system/admins ("Admins"), /system/system-admins
//   ("System admins") and /system/settings ("Settings"), each with its title
//   as the page's h1 and the five names in the menu in that order, then Help and
//   the person's own name. On phones the tab bar holds System, Feature switches
//   and Settings, and Admins and System admins are in the menu.
// - The system admin's shell has a "Sign out" button (on phones in the menu).
// - Setup shows the key as text (desktop) or in the "Add to authenticator app"
//   otpauth:// link (phones and tablets, below 1024px), and the backup codes
//   as ten codes shaped xxxxx-xxxxx.
// - Codes are computed here as RFC 6238 TOTP (SHA-1, 6 digits, 30 seconds).
//   Better Auth refuses a code twice in one 30-second window, so a test that
//   needs a second authenticator code waits for the next window.
// - A sign-in's rate limit is per client address, so every sign-in here comes
//   from a fresh made-up address.

const PASSWORD = "a-long-made-up-password-for-tests";
const SIGN_IN_HEADING = "Sign in to APO App";
const REFUSED = "Incorrect email or password.";
const BAD_CODE = "That code didn't work. Try the newest code in the app.";
// A used backup code and a mistyped one can't be told apart, so both get this.
const BAD_BACKUP_CODE =
  "That code didn't work. Check it, or try another one: each works once.";
const SYSTEM_PAGES: [path: string, title: string][] = [
  ["/system", "System"],
  ["/system/feature-switches", "Feature switches"],
  ["/system/admins", "Admins"],
  ["/system/system-admins", "System admins"],
  ["/system/settings", "Settings"],
];

type Admin = { email: string; password: string };

const MEMBER_COOKIE = "better-auth.session_token";
const SYSTEM_COOKIE = "hq-system.session_token";

const test = base.extend<{ admin: Admin }>({
  admin: async ({}, use) => {
    if (!process.env.DATABASE_URL) {
      if (process.env.CI) throw new Error("CI must set DATABASE_URL");
      base.skip(true, "Needs DATABASE_URL (a seeded Postgres).");
    }
    const db = getDb();
    const email = `system-${randomUUID().slice(0, 8)}@example.test`;
    const { id } = await makeSystemAdmin(email);
    const now = new Date();
    await db
      .update(systemAdmins)
      .set({ twoFactorEnabled: false })
      .where(eq(systemAdmins.id, id));
    await db.insert(systemAdminSignInMethods).values({
      id: randomUUID(),
      accountId: id,
      providerId: "credential",
      userId: id,
      password: await hashPassword(PASSWORD),
      createdAt: now,
      updatedAt: now,
    });
    try {
      await use({ email, password: PASSWORD });
    } finally {
      await db.delete(systemAdmins).where(eq(systemAdmins.id, id));
    }
  },
});

const newAddress = (context: BrowserContext) =>
  context.setExtraHTTPHeaders({
    "x-forwarded-for": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`,
  });

// --- TOTP (RFC 6238) ----------------------------------------------------------

function base32Decode(text: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of text.replace(/=+$/, "").toUpperCase())
    bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8)
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

const counterNow = () => Math.floor(Date.now() / 30_000);

function totp(secret: string, counter = counterNow()): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", base32Decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 0xf;
  const n = (h.readUInt32BE(o) & 0x7fffffff) % 1_000_000;
  return String(n).padStart(6, "0");
}

/** A code no earlier code was made in the window of: waits for the next window if need be. */
async function codeAfter(secret: string, usedCounter: number): Promise<string> {
  while (counterNow() <= usedCounter)
    await new Promise((r) => setTimeout(r, 500));
  return totp(secret);
}

// --- steps ---------------------------------------------------------------------

async function submitPassword(
  page: Page,
  admin: Admin,
  password = admin.password,
) {
  await newAddress(page.context());
  await page.getByLabel("Email").fill(admin.email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await click(page.getByRole("button", { name: "Sign in", exact: true }));
}

async function openSignIn(page: Page, admin: Admin) {
  await page.goto("/system/sign-in");
  await submitPassword(page, admin);
}

async function enterCode(page: Page, code: string) {
  await page.getByLabel("Code", { exact: true }).fill(code);
  await click(page.getByRole("button", { name: "Verify" }));
}

/** The setup step's key, from the otpauth link on phones and tablets or the text on desktop. */
async function readKey(page: Page): Promise<string> {
  const app = page.getByRole("link", { name: "Add to authenticator app" });
  if (await app.count()) {
    const href = (await app.getAttribute("href")) ?? "";
    expect(href).toMatch(/^otpauth:\/\/totp\//);
    return new URL(href).searchParams.get("secret")!;
  }
  const text = await page.locator("body").innerText();
  return text.match(/\b[A-Z2-7]{16,}\b/)![0];
}

async function readBackupCodes(page: Page): Promise<string[]> {
  const text = await page.locator("body").innerText();
  return [...new Set(text.match(/\b[A-Za-z0-9]{5}-[A-Za-z0-9]{5}\b/g) ?? [])];
}

/** Password, setup, backup codes, Continue: leaves the admin on /system, signed in. */
async function firstSignIn(page: Page, admin: Admin) {
  await openSignIn(page, admin);
  await expect(
    page.getByRole("heading", { name: "Set up two-step sign-in" }),
  ).toBeVisible();
  const secret = await readKey(page);
  const counter = counterNow();
  await enterCode(page, totp(secret, counter));
  await expect(
    page.getByRole("heading", { name: "Save your backup codes" }),
  ).toBeVisible();
  const backupCodes = await readBackupCodes(page);
  expect(backupCodes).toHaveLength(10);
  await page
    .getByRole("checkbox", { name: "I've saved my backup codes" })
    .check();
  await click(page.getByRole("button", { name: "Continue" }));
  await expect(page).toHaveURL(/\/system$/);
  return { secret, counter, backupCodes };
}

/** Back to a signed-out browser, as after the admin's session ends. */
async function signOutHere(page: Page) {
  await page.context().clearCookies();
}

const useBackupCode = async (page: Page, code: string) => {
  await click(
    page
      .getByRole("link", { name: "Use a backup code" })
      .or(page.getByRole("button", { name: "Use a backup code" })),
  );
  await page.getByLabel("Backup code").fill(code);
  await click(page.getByRole("button", { name: "Verify" }));
};

// --- the sign-in page ------------------------------------------------------------

test("Confirm the system admin sign-in page at /system/sign-in has the sign-in layout with email and password, a Forgot password? link beside the password, and no Google button", async ({
  page,
}, testInfo) => {
  await page.goto("/system/sign-in");
  await expect(
    page.getByRole("heading", { name: SIGN_IN_HEADING }),
  ).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  const forgot = page.getByRole("link", { name: "Forgot password?" });
  await expect(forgot).toHaveCount(1);
  await expect(forgot).toHaveAttribute("href", "/system/forgot-password");
  await expect(page.getByText("Sign in with Google")).toHaveCount(0);
  await shot(page, testInfo, "system-sign-in");
});

// --- first sign-in -----------------------------------------------------------------

test("Confirm a new system admin login must set up an authenticator app and save its backup codes before reaching the System page", async ({
  page,
  admin,
}, testInfo) => {
  await openSignIn(page, admin);

  // After the right password, the same page asks for setup, not the System page.
  await expect(
    page.getByRole("heading", { name: "Set up two-step sign-in" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/system\/sign-in/);
  if (isPhone(page)) {
    await expect(
      page.getByRole("link", { name: "Add to authenticator app" }),
    ).toHaveAttribute("href", /^otpauth:\/\/totp\//);
    await expect(
      page
        .getByRole("button", { name: "Show QR code" })
        .or(page.getByRole("link", { name: "Show QR code" })),
    ).toBeVisible();
  } else {
    await expect(
      page.getByText("Can't scan it? Enter this key in the app:"),
    ).toBeVisible();
  }
  await expect(page.getByLabel("Code", { exact: true })).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "setup");

  const secret = await readKey(page);
  expect(secret).toMatch(/^[A-Z2-7]{16,}$/);
  await enterCode(page, totp(secret));

  // Backup codes come before anything else; Continue waits for the box.
  await expect(
    page.getByRole("heading", { name: "Save your backup codes" }),
  ).toBeVisible();
  expect(await readBackupCodes(page)).toHaveLength(10);
  await expect(page.getByRole("button", { name: "Copy" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download" })).toBeVisible();
  const cont = page.getByRole("button", { name: "Continue" });
  await expect(cont).toBeDisabled();
  await checkAccessibility(page);
  await shot(page, testInfo, "backup-codes");
  await page
    .getByRole("checkbox", { name: "I've saved my backup codes" })
    .check();
  await expect(cont).toBeEnabled();
  await click(cont);

  await expect(page).toHaveURL(/\/system$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "System" }),
  ).toBeVisible();
  await shot(page, testInfo, "system-after-setup");
});

test("Confirm a wrong code in setup says it didn't work and stays on the setup step", async ({
  page,
  admin,
}, testInfo) => {
  await openSignIn(page, admin);
  await expect(
    page.getByRole("heading", { name: "Set up two-step sign-in" }),
  ).toBeVisible();
  const secret = await readKey(page);
  const wrong = totp(secret) === "000000" ? "111111" : "000000";
  await enterCode(page, wrong);
  await expect(page.getByText(BAD_CODE)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Set up two-step sign-in" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Save your backup codes" }),
  ).toHaveCount(0);
  await shot(page, testInfo, "setup-wrong-code");
});

test("Confirm until two-step setup is finished, the system admin's session reaches none of the system pages", async ({
  page,
  admin,
}) => {
  await openSignIn(page, admin);
  await expect(
    page.getByRole("heading", { name: "Set up two-step sign-in" }),
  ).toBeVisible();
  for (const [path] of SYSTEM_PAGES) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/system\/sign-in/);
    await expect(
      page.getByRole("heading", { name: SIGN_IN_HEADING }),
    ).toBeVisible();
  }
});

// --- later sign-ins ------------------------------------------------------------------

test("Confirm a later sign-in asks for the authenticator code after the right password and lets the right code in", async ({
  page,
  admin,
}, testInfo) => {
  // Waits for the next 30-second window so the code isn't the one used in setup.
  test.setTimeout(90_000);
  const first = await firstSignIn(page, admin);
  await signOutHere(page);

  await page.goto("/system");
  await expect(page).toHaveURL(/\/system\/sign-in/);

  await page.goto("/system/sign-in");
  await submitPassword(page, admin, "not-the-password");
  await expect(page.getByText(REFUSED)).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(admin.email);

  await submitPassword(page, admin);
  await expect(
    page.getByRole("heading", { name: "Two-step sign-in" }),
  ).toBeVisible();
  await expect(
    page.getByText("Enter the 6-digit code from your authenticator app."),
  ).toBeVisible();
  await expect(
    page
      .getByRole("link", { name: "Use a backup code" })
      .or(page.getByRole("button", { name: "Use a backup code" })),
  ).toBeVisible();
  await checkAccessibility(page);
  await shot(page, testInfo, "two-step-step");

  // Still not in: the System page sends the half-signed-in admin back.
  await page.goto("/system");
  await expect(page).toHaveURL(/\/system\/sign-in/);

  await submitPassword(page, admin);
  await enterCode(page, await codeAfter(first.secret, first.counter));
  await expect(page).toHaveURL(/\/system$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "System" }),
  ).toBeVisible();
});

test("Confirm a wrong authenticator code at a later sign-in says it didn't work, and a backup code works once, with a mistyped or used one getting the same answer", async ({
  page,
  admin,
}, testInfo) => {
  const first = await firstSignIn(page, admin);
  const [backup] = first.backupCodes;
  await signOutHere(page);

  await openSignIn(page, admin);
  await expect(
    page.getByRole("heading", { name: "Two-step sign-in" }),
  ).toBeVisible();
  await enterCode(page, totp(first.secret) === "000000" ? "111111" : "000000");
  await expect(page.getByText(BAD_CODE)).toBeVisible();

  // The link swaps the field for a backup code.
  await click(
    page
      .getByRole("link", { name: "Use a backup code" })
      .or(page.getByRole("button", { name: "Use a backup code" })),
  );
  await expect(page.getByLabel("Backup code")).toBeVisible();
  await expect(page.getByLabel("Code", { exact: true })).toHaveCount(0);
  await checkAccessibility(page);
  await page
    .getByLabel("Backup code")
    .fill(mistypedBackupCode(first.backupCodes));
  await click(page.getByRole("button", { name: "Verify" }));
  await expect(page.getByText(BAD_BACKUP_CODE)).toBeVisible();
  await expect(page).toHaveURL(/\/system\/sign-in/);

  // The right one still works after that.
  await page.getByLabel("Backup code").fill(backup);
  await click(page.getByRole("button", { name: "Verify" }));
  await expect(page).toHaveURL(/\/system$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "System" }),
  ).toBeVisible();

  // The same code a second time is refused.
  await signOutHere(page);
  await openSignIn(page, admin);
  await expect(
    page.getByRole("heading", { name: "Two-step sign-in" }),
  ).toBeVisible();
  await useBackupCode(page, backup);
  await expect(page.getByText(BAD_BACKUP_CODE)).toBeVisible();
  await expect(page).toHaveURL(/\/system\/sign-in/);
  await shot(page, testInfo, "backup-code-used");

  // A different backup code still works.
  await page.getByLabel("Backup code").fill(first.backupCodes[1]);
  await click(page.getByRole("button", { name: "Verify" }));
  await expect(page).toHaveURL(/\/system$/);
});

test("Confirm the system admin's code step doesn't send them to an officer for a lost phone", async ({
  page,
  admin,
}) => {
  await firstSignIn(page, admin);
  await signOutHere(page);
  await openSignIn(page, admin);
  await expect(
    page.getByRole("heading", { name: "Two-step sign-in" }),
  ).toBeVisible();
  await expect(page.getByLabel("Code", { exact: true })).toBeVisible();
  await expect(page.getByText(/lost your phone/i)).toHaveCount(0);
});

// --- chapter accounts are separate ---------------------------------------------------

test("Confirm a chapter member's account is refused at /system/sign-in with the ordinary incorrect email or password message", async ({
  page,
}, testInfo) => {
  await page.goto("/system/sign-in");
  await newAddress(page.context());
  await page.getByLabel("Email").fill(SEEDED.plain);
  // Wrong or right, the answer is the same; the seeded members' password
  // isn't known here, so also try a made-up one.
  await page
    .getByLabel("Password", { exact: true })
    .fill("a-long-made-up-password-for-tests");
  await click(page.getByRole("button", { name: "Sign in", exact: true }));
  await expect(page.getByText(REFUSED)).toBeVisible();
  expect(await page.getByText(REFUSED).innerText()).not.toMatch(
    /system admin|chapter|member/i,
  );
  await expect(page).toHaveURL(/\/system\/sign-in/);
  await shot(page, testInfo, "member-refused");
});

test("Confirm the system admin's credentials are refused on the member sign-in at / with the same message", async ({
  page,
  admin,
}) => {
  await page.goto("/");
  await submitPassword(page, admin);
  await expect(page.getByText(REFUSED)).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(admin.email);
  await page.goto("/system");
  await expect(page).toHaveURL(/\/system\/sign-in/);
});

// --- the system admin's pages ----------------------------------------------------------

test("Confirm the signed-in system admin sees each system page with its title, in the menu, in order", async ({
  page,
  context,
  admin,
}, testInfo) => {
  await getDb()
    .update(systemAdmins)
    .set({ twoFactorEnabled: true })
    .where(eq(systemAdmins.email, admin.email));
  await signInSystemAdmin(context, admin.email);
  for (const [path, title] of SYSTEM_PAGES) {
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(
      page.getByRole("heading", { level: 1, name: title }),
    ).toBeVisible();
    await shot(
      page,
      testInfo,
      `system-page-${title.toLowerCase().replace(/ /g, "-")}`,
    );
  }
  await page.goto("/system");
  if (isPhone(page))
    await click(page.getByRole("button", { name: "Open menu" }));
  const scope = isPhone(page)
    ? page.getByRole("dialog").first()
    : page.locator("body");
  await expectMenuOrder(
    page,
    scope,
    SYSTEM_PAGES.map(([, title]) => ["" + title, "link"] as [string, "link"]),
  );
});

test("Confirm a signed-in chapter member, even an admin, gets not found on /system and every page under it", async ({
  context,
  page,
}) => {
  for (const email of [SEEDED.plain, SEEDED.admin]) {
    await context.clearCookies();
    await signIn(context, email);
    for (const [path] of SYSTEM_PAGES) {
      const res = await page.goto(path);
      expect(res?.status(), `${email} opening ${path}`).toBe(404);
      await expect(page).not.toHaveURL(/\/system\/sign-in/);
    }
  }
});

test("Confirm nobody without a session who opens /system is sent to /system/sign-in", async ({
  page,
}) => {
  for (const [path] of SYSTEM_PAGES) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/system\/sign-in/);
    await expect(
      page.getByRole("heading", { name: SIGN_IN_HEADING }),
    ).toBeVisible();
  }
});

// --- both logins in one browser --------------------------------------------------------

/** A member with a password (and a member record, so Home opens), on the given email. */
async function makeMemberWithPassword(email: string, password = PASSWORD) {
  const db = getDb();
  const account = await createAccount(db, {
    email,
    password,
    name: "Pat Member",
  });
  await db.insert(members).values({
    firstName: "Pat",
    lastName: `Both${randomUUID().slice(0, 6)}`,
    email,
    accountId: account.id,
  });
  return { email, password };
}

const cookieNames = async (context: BrowserContext) =>
  (await context.cookies()).map((c) => c.name.replace(/^__Secure-/, ""));

async function signOutOf(page: Page) {
  if (isPhone(page)) {
    await click(page.getByRole("button", { name: "Open menu" }));
    await click(
      page.getByRole("button", { name: "Sign out", exact: true }).first(),
    );
    return;
  }
  await click(page.locator('a[role="button"][href="/menu"]:visible').first());
  await click(page.getByRole("menuitem", { name: "Sign out" }));
}

/** The members' sign-in screen: at / or /?next=..., never a system page. */
async function expectMembersSignIn(page: Page, label: string) {
  await expect(page, label).toHaveURL(/^[^?#]*\/(\?next=.*)?$/);
  await expect(page, label).not.toHaveURL(/\/system/);
  await expect(
    page.getByRole("heading", { name: SIGN_IN_HEADING }),
    label,
  ).toBeVisible();
}

test("Confirm one browser can be signed in as a member and as a system admin at the same time, each opening only its own pages", async ({
  page,
  context,
  admin,
}, testInfo) => {
  const member = await makeMemberWithPassword(
    `both-${randomUUID().slice(0, 8)}@example.test`,
  );
  await firstSignIn(page, admin);

  await page.goto("/sign-in");
  await submitPassword(page, member);
  await expect(page).not.toHaveURL(/\/sign-in/);
  await expect(
    page.getByRole("heading", { name: SIGN_IN_HEADING }),
  ).toHaveCount(0);

  const names = await cookieNames(context);
  expect(names).toContain(MEMBER_COOKIE);
  expect(names).toContain(SYSTEM_COOKIE);

  await page.goto("/system");
  await expect(page).toHaveURL(/\/system$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "System" }),
  ).toBeVisible();
  await page.goto("/events");
  await expect(page).toHaveURL(/\/events/);
  await shot(page, testInfo, "both-logins");
});

test("Confirm each login refuses the other's password with the same words, even when a member and a system admin share an email", async ({
  page,
  admin,
}) => {
  const MEMBER_PASSWORD = "the-members-own-long-password-1";
  await makeMemberWithPassword(admin.email, MEMBER_PASSWORD);

  // The members' sign-in takes the member's password and refuses the admin's.
  await page.goto("/sign-in");
  await submitPassword(page, admin);
  await expect(page.getByText(REFUSED)).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(admin.email);
  await submitPassword(page, admin, "not-the-password");
  const wrong = await page.getByText(REFUSED).innerText();

  // The system admins' sign-in takes the admin's password and refuses the member's.
  await page.goto("/system/sign-in");
  await submitPassword(page, admin, MEMBER_PASSWORD);
  await expect(page.getByText(REFUSED)).toBeVisible();
  expect(await page.getByText(REFUSED).innerText()).toBe(wrong);
  await expect(page).toHaveURL(/\/system\/sign-in/);

  // And each still signs in with its own.
  await submitPassword(page, admin);
  await expect(
    page.getByRole("heading", { name: "Set up two-step sign-in" }),
  ).toBeVisible();
});

test("Confirm signing out of the system admin login leaves the member signed in, and signing out of the member login leaves the system admin signed in", async ({
  page,
  context,
}) => {
  const other = await makeSystemAdmin();
  try {
    await signIn(context, SEEDED.plain);
    await signInSystemAdmin(context, other.email);

    await page.goto("/system");
    await expect(page).toHaveURL(/\/system$/);
    await signOutOf(page);
    await expect(page).toHaveURL(/\/system\/sign-in/);
    let names = await cookieNames(context);
    expect(names).toContain(MEMBER_COOKIE);
    expect(names).not.toContain(SYSTEM_COOKIE);
    expect(
      await getDb()
        .select()
        .from(systemAdminSessions)
        .where(eq(systemAdminSessions.userId, other.id)),
    ).toHaveLength(0);
    await page.goto("/events");
    await expect(page).toHaveURL(/\/events/);

    await signInSystemAdmin(context, other.email);
    await signOutOf(page);
    await expectMembersSignIn(page, "after the member signs out");
    names = await cookieNames(context);
    expect(names).not.toContain(MEMBER_COOKIE);
    expect(names).toContain(SYSTEM_COOKIE);
    await page.goto("/system");
    await expect(page).toHaveURL(/\/system$/);
  } finally {
    await getDb().delete(systemAdmins).where(eq(systemAdmins.id, other.id));
  }
});

test("Confirm a member's session alone never opens a system page, and a system admin's session alone never opens a member's page", async ({
  page,
  context,
}) => {
  const other = await makeSystemAdmin();
  try {
    await signInSystemAdmin(context, other.email);
    for (const path of ["/", "/events", "/members"]) {
      await page.goto(path);
      await expectMembersSignIn(page, path);
    }
  } finally {
    await getDb().delete(systemAdmins).where(eq(systemAdmins.id, other.id));
  }
});
