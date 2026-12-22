// Helpers for resetting someone's two-step sign-in. Not a test file. Every test
// makes its own officer and member and looks only at them.
import { randomUUID } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { and, eq, inArray, sql } from "drizzle-orm";
import pg from "pg";
import { createAccount } from "../../server/accounts.ts";
import { getDb } from "../../server/db/index.ts";
import {
  accounts,
  grants,
  members,
  outbox,
  sessions,
  twoFactors,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { grantOnly } from "./invitations-helpers";
import { makeMember, tag } from "./roster-helpers";
import { click } from "./shell-helpers";

export const RESET_PERMISSION = "force-a-password-reset";

// The one the admin role's specs hold while they expect to know who can change
// permissions.
const ADMINS_LOCK = 40_000_078;

/**
 * Lets these members change permissions, without making them admins, while
 * `body` runs. A test that also takes the system admin login does so first.
 */
export async function whileChangingPermissions(
  memberIds: string[],
  body: () => Promise<void>,
) {
  // A connection of its own: the app's pool only has two.
  const lock = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await lock.connect();
  try {
    await lock.query("select pg_advisory_lock($1)", [ADMINS_LOCK]);
    try {
      for (const id of memberIds) await grantOnly(id, "change-permissions");
      await body();
    } finally {
      await getDb().delete(grants).where(inArray(grants.memberId, memberIds));
    }
  } finally {
    // Closing the connection lets the lock go.
    await lock.end();
  }
}

/**
 * Marks an account as having an authenticator app set up. The key and codes are
 * made up: nothing here signs in with them.
 */
export async function turnOnTwoStep(accountId: string) {
  const db = getDb();
  await db
    .update(accounts)
    .set({ twoFactorEnabled: true })
    .where(eq(accounts.id, accountId));
  await db.insert(twoFactors).values({
    id: randomUUID(),
    secret: "made-up-secret",
    backupCodes: "made-up-codes",
    userId: accountId,
  });
}

/** An officer whose only permission is the one that resets sign-ins. */
export async function makeResetter() {
  const officer = await makeMember({ lastName: `Reset${tag()}`, signIn: true });
  await grantOnly(officer.id, RESET_PERMISSION);
  const [row] = await getDb()
    .select({ accountId: members.accountId })
    .from(members)
    .where(eq(members.id, officer.id));
  return { ...officer, accountId: row!.accountId! };
}

/** A member called Pat with a password, with two-step sign-in set up unless told not to. */
export async function makeTarget(options: { setUp?: boolean } = {}) {
  const lastName = `Lostphone${tag()}`;
  const email = `lost-${randomUUID().slice(0, 8)}@example.test`;
  const name = `Pat ${lastName}`;
  const { id: accountId } = await createAccount(getDb(), {
    email,
    password: "a-long-made-up-password-for-tests",
    name,
  });
  const [m] = await getDb()
    .insert(members)
    .values({ firstName: "Pat", lastName, email, accountId })
    .returning({ id: members.id });
  if (options.setUp ?? true) await turnOnTwoStep(accountId);
  return { id: m!.id, accountId, email, name };
}

/** Leaves a session behind for this account, as if signed in on another device. */
export async function signInElsewhere(browser: Browser, email: string) {
  const context = await browser.newContext();
  try {
    await signIn(context, email);
  } finally {
    await context.close();
  }
}

export const sessionCount = async (accountId: string) =>
  (
    await getDb()
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, accountId))
  ).length;

/** Whether anything of the account's two-step sign-in is still there. */
export async function twoStepState(accountId: string) {
  const db = getDb();
  const [account] = await db
    .select({ enabled: accounts.twoFactorEnabled })
    .from(accounts)
    .where(eq(accounts.id, accountId));
  const rows = await db
    .select({ id: twoFactors.id })
    .from(twoFactors)
    .where(eq(twoFactors.userId, accountId));
  return { enabled: account!.enabled, apps: rows.length };
}

/** How many reset emails are queued for this person. */
export async function resetEmailCount(person: {
  id: string;
  accountId: string;
  email: string;
}) {
  const mentions = (text: string) =>
    sql`${outbox.payload}::text ilike ${"%" + text + "%"}`;
  return (
    await getDb()
      .select({ id: outbox.id })
      .from(outbox)
      .where(
        and(
          eq(outbox.kind, "two-step-reset-email"),
          sql`(${mentions(person.id)} or ${mentions(person.accountId)} or ${mentions(person.email)})`,
        ),
      )
  ).length;
}

export const moreActions = (page: Page) =>
  page.getByRole("button", { name: "More actions" });
export const resetItem = (page: Page) =>
  page.getByRole("menuitem", { name: "Reset two-step sign-in…" });
export const forceItem = (page: Page) =>
  page.getByRole("menuitem", { name: "Force password reset…" });
export const resetDialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog"));

/** The dialog's title, what it says will happen, the warning and both buttons. */
export async function expectResetDialog(
  page: Page,
  name: string,
  firstName: string,
  whenTheySetUp = "They sign in without a code until they set it up again.",
) {
  const dialog = resetDialog(page);
  await expect(
    dialog.getByRole("heading", { name: `Reset ${name}'s two-step sign-in?` }),
  ).toBeVisible();
  await expect(
    dialog.getByText(
      `They're signed out on every device, and their authenticator app and backup codes stop working. ${whenTheySetUp}`,
    ),
  ).toBeVisible();
  await expect(
    dialog.getByText(
      `Check it's really ${firstName} first. Talk to them in person or call: someone who has their password could be the one asking.`,
    ),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Reset two-step sign-in" }),
  ).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeVisible();
  return dialog;
}

export async function openResetDialog(page: Page) {
  await click(moreActions(page));
  await click(resetItem(page));
  await expect(resetDialog(page)).toBeVisible();
}
