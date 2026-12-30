// Helpers for the Sign in with Google specs: a member of their own in the e2e
// database (with or without a password), the Google sign-in connection as
// Better Auth keeps it, and the walk through the fake Google's screen
// (fake-google-server.ts, port 3103). Each test makes its own member, and the
// member's Google address is their HQ sign-in email, since a connected Google
// account must use that address. Parallel tests never share anything.
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { createAccount } from "../../server/accounts.ts";
import { getDb } from "../../server/db/index.ts";
import { accounts, members, signInMethods } from "../../server/db/schema.ts";
import { PORT } from "../support/ports";
import { expect } from "../support/test";

/** Better Auth's provider id for Google sign-in (the calendar's is "google-calendar"). */
export const GOOGLE_PROVIDER = "google";
export const PASSWORD = "a-long-made-up-password-for-tests";
export const SIGN_IN_HEADING = "Sign in to APO App";
export const ACCOUNT = "/settings/account";

export type Member = {
  email: string;
  userId: string;
  /** Their Google address: the same as their sign-in email. */
  address: string;
};

/** A member with an account, unique to the test. With `password`, they also have a password. */
export async function makeMember(options: { password: boolean }) {
  const tag = randomUUID().slice(0, 8);
  const email = `gsi-${tag}@example.test`;
  const db = getDb();
  let userId = `user-gsi-${tag}`;
  if (options.password) {
    userId = (
      await createAccount(db, {
        email,
        password: PASSWORD,
        name: `Gwen ${tag}`,
      })
    ).id;
  } else {
    await db
      .insert(accounts)
      .values({ id: userId, name: `Gwen ${tag}`, email });
  }
  await db
    .insert(members)
    .values({ firstName: "Gwen", lastName: tag, email, accountId: userId });
  return { email, userId, address: email } satisfies Member;
}

/** A Google address no HQ account uses. */
export const strangerAddress = () =>
  `stranger-${randomUUID().slice(0, 8)}@example.com`;

/** The `account` rows (Better Auth's connections) a member has for Google sign-in. */
export async function googleRows(userId: string) {
  const { rows } = await getDb().$client.query(
    "select * from account where user_id = $1 and provider_id = $2",
    [userId, GOOGLE_PROVIDER],
  );
  return rows as Record<string, string | null>[];
}

/**
 * What a member's connecting of Google sign-in left behind: their audit log
 * entries for it, and the emails queued to them about it.
 */
export async function connectRecords(member: Member) {
  const client = getDb().$client;
  const audit = await client.query(
    `select a.summary from audit_log a
       join members m on m.id = a.actor_member_id
      where m.account_id = $1 and a.action = 'google-sign-in.connect'`,
    [member.userId],
  );
  const emails = await client.query(
    `select 1 from outbox
      where kind = 'google-sign-in-email'
        and payload->>'to' = $1 and payload->>'connected' = 'true'`,
    [member.email],
  );
  return {
    audit: (audit.rows as { summary: string }[]).map((r) => r.summary),
    emails: emails.rows.length,
  };
}

/** How many HQ accounts and member records have this email. */
export async function recordsFor(email: string) {
  const client = getDb().$client;
  const count = async (sql: string) =>
    (await client.query(sql, [email.toLowerCase()])).rows.length;
  return {
    accounts: await count('select 1 from "user" where lower(email) = $1'),
    members: await count("select 1 from members where lower(email) = $1"),
  };
}

/** Outlines the target so QA can annotate the step, then clicks it. */
export async function click(target: Locator) {
  await target.evaluate(
    (el) => ((el as HTMLElement).style.outline = "3px solid #e5484d"),
  );
  await target.click();
}

export const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name }).or(scope.getByRole("link", { name }));

const onHq = (url: URL) =>
  url.port === String(PORT) && !url.pathname.startsWith("/api/");

/**
 * On the fake Google's screen: types the Google account and allows or
 * cancels, then waits to be back on HQ (past Better Auth's own address).
 */
export async function throughGoogle(
  page: Page,
  address: string,
  decision: "Allow" | "Cancel" = "Allow",
) {
  await page.waitForURL((url) => url.pathname === "/o/oauth2/v2/auth");
  await page.getByLabel("Google account").fill(address);
  await click(page.getByRole("button", { name: decision }));
  await page.waitForURL(onHq);
}

/** The "Sign in with Google" box on Settings > Account. */
export const googleBox = (page: Page) =>
  page.getByRole("region", { name: "Sign in with Google" });

/** A Google connection made directly, as Better Auth keeps one. */
export async function linkGoogle(userId: string) {
  await getDb()
    .insert(signInMethods)
    .values({
      id: randomUUID(),
      accountId: `google-${userId}`,
      providerId: GOOGLE_PROVIDER,
      userId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
}

/** Presses Continue with Google, which opens Google's screen. */
export async function startConnecting(page: Page) {
  await click(button(googleBox(page), "Continue with Google"));
}

/** Connects Google from Settings > Account, as the member does. */
export async function connectGoogle(page: Page, address: string) {
  await page.goto(ACCOUNT);
  await startConnecting(page);
  await throughGoogle(page, address);
  await expect(page).toHaveURL(new RegExp(`${ACCOUNT}`));
  await expect(page.getByText("Connected.", { exact: true })).toBeVisible();
}

export async function expectSignInScreen(page: Page) {
  await expect(
    page.getByRole("heading", { name: SIGN_IN_HEADING }),
  ).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
}

export async function expectHome(page: Page) {
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
}
