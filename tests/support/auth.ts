import type { BrowserContext } from "@playwright/test";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import { authOptions } from "@/server/auth.ts";
import { getDb, type Database } from "@/server/db/index.ts";
import { accounts } from "@/server/db/schema.ts";

// A test-only Better Auth with the app's settings plus Better Auth's test
// helpers, which make sessions without a password. It never ships in the app.
function makeTestAuth(db: Database) {
  const options = authOptions(db);
  return betterAuth({
    ...options,
    plugins: [...options.plugins, testUtils()],
  });
}

/** Session cookies for the account with this email, made without a password. */
export async function sessionCookies(db: Database, email: string) {
  const [account] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.email, email));
  if (!account) throw new Error(`No seeded account has the email ${email}.`);
  const { test } = await makeTestAuth(db).$context;
  return test.getCookies({ userId: account.id, domain: "localhost" });
}

/**
 * Signs the browser in as a seeded account (by email) in one step, without a
 * sign-in page: makes a session in the e2e database and sets its signed
 * cookies. Needs DATABASE_URL and BETTER_AUTH_SECRET, as the app server has.
 */
export async function signIn(
  context: BrowserContext,
  email: string,
): Promise<void> {
  await context.addCookies(await sessionCookies(getDb(), email));
}
