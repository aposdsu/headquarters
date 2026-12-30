// Helpers for the specs about a system admin's own password and sign-in, and
// about changing another system admin's sign-in. Not a test file.
//
// Assumptions the build must meet (on top of the system admin sign-in's):
// - Your account (/system/account) has a box "Sign-in" with a row each for
//   Email (with "Change email"), Password ("Changed ..." and a "Change
//   password" button), Two-step sign-in ("On, with an authenticator app" and
//   "Set up again") and Backup codes ("10 of 10 left" and "Get new codes").
// - The system admin's emails (reset, removed, password changed, two-step
//   sign-in set up again, new backup codes) are queued in the outbox for the
//   person affected, as the members' are. The fake Google takes no email, so
//   they stay there for a test to read.
import { createHmac, randomUUID } from "node:crypto";
import type { Browser, Locator, Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { and, eq, like, sql } from "drizzle-orm";
import pg from "pg";
import { getDb } from "../../server/db/index.ts";
import {
  accounts,
  admins,
  outbox,
  signInMethods,
  systemAdminSessions,
  systemAdminSignInMethods,
  systemAdminVerifications,
  systemAdmins,
} from "../../server/db/schema.ts";
import { expect } from "../support/test";
import { makeMember } from "./roster-helpers";
import { click, isPhone } from "./shell-helpers";
import { makeSystemAdmin } from "./system-page-helpers";
import { madeUpLastName } from "./system-admin-names-helpers";

export { test } from "./sending-account-helpers";
export { makeSystemAdmin, madeUpLastName };

export const PASSWORD = "a-long-made-up-password-for-tests";
export const NEW_PASSWORD = "another-long-made-up-password";
export const SYSTEM_ADMINS = "/system/system-admins";
export const SETTINGS = "/system/settings";
export const ACCOUNT = "/system/account";

// --- TOTP (RFC 6238, SHA-1, 6 digits, 30 seconds) ------------------------------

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

export function totp(secret: string, counter = counterNow()): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", base32Decode(secret)).update(msg).digest();
  const o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/**
 * A code from a 30-second window later than `usedCounter`: Better Auth refuses
 * a code twice in one window, so a refusal is never because of a repeat.
 * Waits for the next window when it has to.
 */
export async function codeAfter(secret: string, usedCounter: number) {
  while (counterNow() <= usedCounter)
    await new Promise((r) => setTimeout(r, 500));
  const counter = counterNow();
  return { code: totp(secret, counter), counter };
}

/** Six digits that are not the code for the window before, this one or the next. */
export function wrongCodeFor(secret: string) {
  const c = counterNow();
  const valid = [c - 1, c, c + 1].map((n) => totp(secret, n));
  return ["000000", "111111", "222222"].find((x) => !valid.includes(x))!;
}

/** A backup code's shape that isn't one of these. */
export const mistypedBackupCode = (codes: string[]) =>
  codes.includes("aaaaa-aaaaa") ? "bbbbb-bbbbb" : "aaaaa-aaaaa";

// --- a system admin who can sign in --------------------------------------------

export type SignInAdmin = Awaited<ReturnType<typeof makeSignInAdmin>>;

/**
 * A named system admin with a password and nothing else set up, as one added
 * and given a password is: two-step sign-in is set up at the first sign-in.
 */
export async function makeSignInAdmin(first = "Morgan") {
  const last = madeUpLastName();
  const made = await makeSystemAdmin(undefined, {
    firstName: first,
    lastName: last,
  });
  const now = new Date();
  await getDb()
    .update(systemAdmins)
    .set({ twoFactorEnabled: false })
    .where(eq(systemAdmins.id, made.id));
  await getDb()
    .insert(systemAdminSignInMethods)
    .values({
      id: randomUUID(),
      accountId: made.id,
      providerId: "credential",
      userId: made.id,
      password: await hashPassword(PASSWORD),
      createdAt: now,
      updatedAt: now,
    });
  return { ...made, first, last, full: `${first} ${last}`, password: PASSWORD };
}

/** A system admin with a password, already set up for two-step sign-in, for tests that sign in with a session. */
export async function makeAdminWithPassword(first = "Morgan") {
  const admin = await makeSignInAdmin(first);
  await getDb()
    .update(systemAdmins)
    .set({ twoFactorEnabled: true })
    .where(eq(systemAdmins.id, admin.id));
  return admin;
}

/** Sign-in limits count by network address; each browser here gets its own. */
export const newAddress = (page: Page) =>
  page.context().setExtraHTTPHeaders({
    "x-forwarded-for": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`,
  });

export async function enterCode(page: Page, code: string) {
  await page.getByLabel("Code", { exact: true }).fill(code);
  await click(page.getByRole("button", { name: "Verify" }));
}

/** The setup step's key, from the otpauth link on phones and tablets or the text on desktop. */
export async function readKey(page: Page): Promise<string> {
  const app = page.getByRole("link", { name: "Add to authenticator app" });
  if (await app.count()) {
    const href = (await app.getAttribute("href")) ?? "";
    return new URL(href).searchParams.get("secret")!;
  }
  const text = await page.locator("body").innerText();
  return text.match(/\b[A-Z2-7]{16,}\b/)![0];
}

export async function readBackupCodes(page: Page): Promise<string[]> {
  const text = await page.locator("body").innerText();
  return [...new Set(text.match(/\b[A-Za-z0-9]{5}-[A-Za-z0-9]{5}\b/g) ?? [])];
}

export type Authenticator = {
  secret: string;
  /** The window of the last code made from it. */
  counter: number;
  backupCodes: string[];
};

/**
 * Signs in at the sign-in page with the password, sets up the authenticator
 * app and saves the backup codes, leaving the page signed in on /system.
 */
export async function signInAndSetUp(
  page: Page,
  admin: SignInAdmin,
): Promise<Authenticator> {
  await newAddress(page);
  await page.goto("/system/sign-in");
  await page.getByLabel("Email").fill(admin.email);
  await page.getByLabel("Password", { exact: true }).fill(admin.password);
  await click(page.getByRole("button", { name: "Sign in", exact: true }));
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

/**
 * Tries a full sign-in in a browser of its own (nothing carried over) with a
 * code from the authenticator app or a backup code. True when it reaches the
 * System page.
 */
export async function signsIn(
  browser: Browser,
  baseURL: string | undefined,
  email: string,
  password: string,
  second: { code: string } | { backupCode: string },
): Promise<boolean> {
  const fresh = await browser.newContext({ baseURL });
  try {
    const p = await fresh.newPage();
    await newAddress(p);
    await p.goto("/system/sign-in");
    await p.getByLabel("Email").fill(email);
    await p.getByLabel("Password", { exact: true }).fill(password);
    await click(p.getByRole("button", { name: "Sign in", exact: true }));
    await expect(p.getByLabel("Code", { exact: true })).toBeVisible();
    if ("code" in second) {
      await enterCode(p, second.code);
    } else {
      await click(
        p
          .getByRole("link", { name: "Use a backup code" })
          .or(p.getByRole("button", { name: "Use a backup code" })),
      );
      await p.getByLabel("Backup code").fill(second.backupCode);
      await click(p.getByRole("button", { name: "Verify" }));
    }
    try {
      await expect(p).toHaveURL(/\/system$/, { timeout: 8_000 });
      return true;
    } catch {
      return false;
    }
  } finally {
    await fresh.close();
  }
}

/** Whether the password alone is accepted: the page then asks for a code. */
export async function passwordIsAccepted(
  browser: Browser,
  baseURL: string | undefined,
  email: string,
  password: string,
): Promise<boolean> {
  const fresh = await browser.newContext({ baseURL });
  try {
    const p = await fresh.newPage();
    await newAddress(p);
    await p.goto("/system/sign-in");
    await p.getByLabel("Email").fill(email);
    await p.getByLabel("Password", { exact: true }).fill(password);
    await click(p.getByRole("button", { name: "Sign in", exact: true }));
    const code = p.getByLabel("Code", { exact: true });
    const refused = p.getByText("Incorrect email or password.");
    await expect(code.or(refused)).toBeVisible();
    return (await code.count()) > 0;
  } finally {
    await fresh.close();
  }
}

// --- screens --------------------------------------------------------------------

export const rowFor = (page: Page, text: string | RegExp) =>
  page
    .getByRole("main")
    .getByRole("listitem")
    .or(page.getByRole("main").getByRole("row"))
    .filter({ hasText: text });

/** The row on Your account with this name, such as "Password". */
export const signingInRow = (page: Page, name: string) =>
  page
    .getByRole("main")
    .getByRole("listitem")
    .filter({ hasText: name })
    .filter({ has: page.getByRole("button") })
    .first();

export async function openYourAccount(page: Page) {
  await page.goto(ACCOUNT);
  await expect(
    page.getByText("Sign-in", { exact: true }).first(),
  ).toBeVisible();
}

export const fieldError = (page: Page, text: string | RegExp) =>
  page.getByText(text).first();

/** The "…" menu on a System admins or Admins row opened, for this name. */
export async function openMore(page: Page, name: string) {
  await click(page.getByRole("button", { name: `More for ${name}` }));
}

export const confirmDialog = (page: Page) =>
  page.getByRole("dialog", { name: "Confirm your identity" });

export async function fillConfirmCode(page: Page, code: string) {
  const dialog = confirmDialog(page);
  await dialog.getByLabel("6-digit code").fill(code);
  await click(dialog.getByRole("button", { name: "Confirm" }));
}

// --- what the database holds ----------------------------------------------------

/** Emails queued for this person, newest first, whatever kind they are. */
export async function emailsFor(...needles: string[]): Promise<string[]> {
  const rows = await getDb()
    .select({ payload: sql<string>`${outbox.payload}::text` })
    .from(outbox)
    .where(
      sql.join(
        needles.map((n) => sql`${outbox.payload}::text ilike ${"%" + n + "%"}`),
        sql` or `,
      ),
    )
    .orderBy(sql`${outbox.createdAt} desc`);
  return rows.map((r) => r.payload.replace(/\\\//g, "/"));
}

export const sessionsOf = async (adminId: string) =>
  (
    await getDb().$client.query(
      "select count(*)::int as n from system_admin_sessions where user_id = $1",
      [adminId],
    )
  ).rows[0].n as number;

export const adminRow = async (id: string) =>
  (await getDb().select().from(systemAdmins).where(eq(systemAdmins.id, id)))[0];

export const hasPassword = async (id: string) =>
  (
    await getDb()
      .select({ id: systemAdminSignInMethods.id })
      .from(systemAdminSignInMethods)
      .where(eq(systemAdminSignInMethods.userId, id))
  ).length > 0;

// --- an admin member for the Admins page -----------------------------------------

const ADMINS_LOCK = 40_000_078;

/**
 * A member with a sign-in who is an admin. The Admins tab's tests expect the
 * seeded admin to be the only one, and hold this lock for that: this holds it
 * until `release`, which also takes the admin role away again.
 */
export async function makeAdminMember() {
  const lock = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await lock.connect();
  await lock.query("select pg_advisory_lock($1)", [ADMINS_LOCK]);
  const last = madeUpLastName();
  const member = await makeMember({
    firstName: "Priya",
    lastName: last,
    signIn: true,
  });
  await getDb().insert(admins).values({ memberId: member.id });
  const [account] = await getDb()
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.email, member.email));
  return {
    ...member,
    last,
    full: `Priya ${last}`,
    accountId: account!.id,
    release: async () => {
      try {
        await getDb().delete(admins).where(eq(admins.memberId, member.id));
      } finally {
        await lock.end();
      }
    },
  };
}

/**
 * The audit log's row for a change, opened as the seeded admin: a table row
 * (a list item on phones), found by who made it and the record, since the
 * sentence is only the entry's title.
 */
export function auditEntry(page: Page, ...texts: string[]): Locator {
  let rows = page
    .getByRole("main")
    .getByRole(isPhone(page) ? "listitem" : "row");
  for (const t of texts) rows = rows.filter({ hasText: t });
  return rows.first();
}

/** A password for a member's sign-in, as an admin member who chose one has. */
export async function giveMemberPassword(accountId: string) {
  const now = new Date();
  await getDb()
    .insert(signInMethods)
    .values({
      id: randomUUID(),
      accountId,
      providerId: "credential",
      userId: accountId,
      password: await hashPassword(PASSWORD),
      createdAt: now,
      updatedAt: now,
    });
}

/**
 * Records that every session this system admin has just passed Confirm it's
 * you, for tests whose subject is something else (such as what the new person
 * sees). Call it after signing the browser in with `signInSystemAdmin`.
 */
export async function markConfirmed(adminId: string) {
  const db = getDb();
  const sessions = await db
    .select({ id: systemAdminSessions.id })
    .from(systemAdminSessions)
    .where(eq(systemAdminSessions.userId, adminId));
  expect(sessions.length, "a session to confirm").toBeGreaterThan(0);
  const at = new Date();
  for (const s of sessions) {
    const identifier = `confirmed-it-is-you-${s.id}`;
    await db
      .delete(systemAdminVerifications)
      .where(eq(systemAdminVerifications.identifier, identifier));
    await db.insert(systemAdminVerifications).values({
      id: randomUUID(),
      identifier,
      value: adminId,
      expiresAt: new Date(at.getTime() + 15 * 60 * 1000),
      createdAt: at,
      updatedAt: at,
    });
  }
}

/** Lets the confirmation run out on the server, as 15 minutes passing does. */
export async function expireConfirmation(adminId: string) {
  await getDb()
    .update(systemAdminVerifications)
    .set({ expiresAt: new Date(Date.now() - 60_000) })
    .where(
      and(
        eq(systemAdminVerifications.value, adminId),
        like(systemAdminVerifications.identifier, "confirmed-it-is-you-%"),
      ),
    );
}

// --- adding a system admin: the page's button, its dialog, then the link ---------

export const addDialog = (page: Page) =>
  page.getByRole("dialog", { name: "Add a system admin" });

export const setupLinkDialog = (page: Page) =>
  page.getByRole("dialog", { name: "Send them their setup link" });

/**
 * Opens "Add a system admin" for a session that has already confirmed its
 * identity (Add then goes straight to its dialog), types the email and presses
 * Add system admin.
 */
export async function addSystemAdmin(page: Page, email: string) {
  await click(page.getByRole("button", { name: "Add a system admin" }));
  const dialog = addDialog(page);
  await dialog.getByLabel("Email").fill(email);
  await click(dialog.getByRole("button", { name: "Add system admin" }));
}
