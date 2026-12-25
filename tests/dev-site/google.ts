import { expect, type Browser, type Page } from "@playwright/test";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/server/db/index.ts";
import { systemAdmins } from "@/server/db/schema.ts";
import { SEED_PASSWORD } from "@/server/db/seed.ts";
import { recoverSystemAdmin } from "@/server/recovery.ts";
import { systemSessionCookies } from "../support/auth";

// What the browser tests of the mocks of Google share: signing in to HQ, and
// allowing it something on the mock's consent page.

export const menu = (page: Page) =>
  page.getByRole("navigation", { name: "Menu" });

export async function signIn(page: Page, email: string) {
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(SEED_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(menu(page)).toBeVisible({ timeout: 30_000 });
}

/** Allows on the mock's consent page, as `email`, with these boxes unticked. */
export async function allow(
  page: Page,
  email: string,
  unticked: string[] = [],
) {
  await page.waitForURL((url) => url.pathname === "/test/mocks/google");
  await expect(page.getByText("This is a mock, not Google.")).toBeVisible();
  await expect(page.locator("input[type=password]")).toHaveCount(0);
  await page.getByRole("radio", { name: email }).check();
  for (const name of unticked)
    await page.getByRole("checkbox", { name }).uncheck();
  await page.getByRole("button", { name: "Allow" }).click();
  await page.waitForURL((url) => !/^\/(test|api)\//.test(url.pathname));
}

/** The mocks' list of HQ's own accounts, and who gave it access. */
export const ownAccounts = (page: Page) =>
  page.getByRole("region", { name: "Google sign-in" });

/** The page of a system admin, who has two-step sign-in set up. */
export async function systemAdmin(browser: Browser, baseURL?: string) {
  const db = getDb();
  const [existing] = await db
    .select({ email: systemAdmins.email })
    .from(systemAdmins)
    .orderBy(systemAdmins.createdAt)
    .limit(1);
  const { email } =
    existing ??
    (await recoverSystemAdmin(db, { email: "system-admin@example.test" }));
  // A system admin with no name is asked for one before any system page, so
  // one without gets a made-up name; a name already given is kept.
  await db
    .update(systemAdmins)
    .set({
      twoFactorEnabled: true,
      firstName: sql`coalesce(${systemAdmins.firstName}, 'Morgan')`,
      lastName: sql`coalesce(${systemAdmins.lastName}, 'Ellis')`,
    })
    .where(eq(systemAdmins.email, email));
  const context = await browser.newContext({ baseURL });
  await context.addCookies(await systemSessionCookies(db, email));
  return context.newPage();
}
