import type { BrowserContext } from "@playwright/test";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { eq, sql } from "drizzle-orm";
import { authOptions } from "@/server/auth.ts";
import { getDb, type Database } from "@/server/db/index.ts";
import { accounts, systemAdmins } from "@/server/db/schema.ts";
import { systemAuthOptions } from "@/server/system-auth.ts";

// A test-only Better Auth with the app's settings plus Better Auth's test
// helpers, which make sessions without a password. It never ships in the app.
function makeTestAuth(db: Database) {
  const options = authOptions(db);
  return betterAuth({
    ...options,
    plugins: [...options.plugins, testUtils()],
  });
}

function makeSystemTestAuth(db: Database) {
  const options = systemAuthOptions(db);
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

/**
 * Session cookies for the system admin with this email, made without a
 * password, under the system admins' own cookie names. Their pages open only
 * once two-step sign-in is set up.
 */
export async function systemSessionCookies(db: Database, email: string) {
  const [admin] = await db
    .select({ id: systemAdmins.id })
    .from(systemAdmins)
    .where(sql`lower(${systemAdmins.email}) = ${email.toLowerCase()}`);
  if (!admin) throw new Error(`No system admin has the email ${email}.`);
  const { test } = await makeSystemTestAuth(db).$context;
  return test.getCookies({ userId: admin.id, domain: "localhost" });
}
