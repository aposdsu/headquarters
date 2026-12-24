import {
  expect,
  test as base,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { readMigrations } from "@/scripts/migrations.ts";
import { SEED_PASSWORD, seedAccounts } from "@/server/db/seed.ts";
import { DEV_DATABASE } from "@/server/site.ts";

// What the dev site has to do before a version goes live. It reads and signs
// in, and changes nothing. The people are the made-up chapter's.

/** One of each kind of person the made-up chapter has. */
const PEOPLE = {
  "an executive board officer": "avery.lin@example.test",
  "the treasurer": "jordan.reyes@example.test",
  "a committee chair": "sam.okafor@example.test",
  "an admin": "riley.nguyen@example.test",
  "an Active with no position": "casey.patel@example.test",
  "an alum": "taylor.brooks@example.test",
  "a Potential New Member": "jamie.chen@example.test",
};

const SIGNED_OUT = ["/", "/about", "/privacy", "/help", "/forgot-password"];

/**
 * What the site answers, as JSON. Playwright's own error for a request lists
 * the headers it was sent with, and the run's log is public, so one that fails
 * is said in other words.
 */
async function ask(
  context: BrowserContext,
  address: string,
  headers: Record<string, string> = {},
) {
  try {
    const answer = await context.request.get(address, {
      headers,
      timeout: 30_000,
    });
    if (answer.ok()) return await answer.json();
  } catch {
    // Said below, without the error's own words.
  }
  throw new Error(`${address.split("?")[0]} gave no usable answer.`);
}

/**
 * Opens the way past Vercel's sign-in, and makes sure this is the dev site
 * before anything is typed. The secret goes only to the dev site itself, never
 * as a header on every request, which would send it to other sites too.
 */
async function enter(context: BrowserContext) {
  const secret = process.env.VERCEL_BYPASS_SECRET;
  const headers = secret && {
    "x-vercel-protection-bypass": secret,
    "x-vercel-set-bypass-cookie": "true",
  };
  const { site } = await ask(context, "/api/version", headers || {});
  expect(site).toBe("dev");
}

const test = base.extend({
  context: async ({ context }, provide) => {
    await enter(context);
    await provide(context);
  },
});

/** Opens an address and says what's wrong with the page, or null. */
async function problem(page: Page, address: string): Promise<string | null> {
  const response = await page.goto(address).catch(() => null);
  if (!response) return `${address} didn't open`;
  if (!response.ok()) return `${address} answered ${response.status()}`;
  const heading = page.getByRole("main").getByRole("heading", { level: 1 });
  const shown = await heading
    .first()
    .waitFor({ timeout: 20_000 })
    .then(
      () => true,
      () => false,
    );
  if (!shown) return `${address} showed no heading`;
  const failed = page.getByText(
    /Something went wrong|HQ couldn’t load this page/,
  );
  return (await failed.count()) > 0 ? `${address} failed to load` : null;
}

async function problems(page: Page, addresses: string[]) {
  const found = [];
  for (const address of addresses) found.push(await problem(page, address));
  return found.filter((one) => one !== null);
}

test("every database change is there", async ({ context }) => {
  const { database, migrations } = await ask(
    context,
    "/api/version?database=1",
  );
  expect(database).toBe(DEV_DATABASE);
  const missing = readMigrations("drizzle")
    .filter(({ createdAt }) => !migrations.includes(createdAt))
    .map(({ tag }) => tag);
  expect(missing).toEqual([]);
});

test("a visitor can open the public pages", async ({ page }) => {
  expect(await problems(page, SIGNED_OUT)).toEqual([]);
});

for (const [who, email] of Object.entries(PEOPLE)) {
  test(`${who} can sign in and open their pages`, async ({ page }) => {
    expect(seedAccounts.map((a) => a.email)).toContain(email);
    await page.goto("/");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(SEED_PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();

    // The menu lists what this person may open, so it says which pages to try.
    const menu = page.getByRole("navigation", { name: "Menu" });
    await expect(
      menu,
      "signed in. If someone changed this made-up person on the dev site, start its database again.",
    ).toBeVisible({ timeout: 30_000 });
    const pages = await menu
      .locator('a[href^="/"]')
      .evaluateAll((links) => [
        ...new Set(links.map((link) => link.getAttribute("href")!)),
      ]);
    expect(pages.length).toBeGreaterThan(3);
    expect(await problems(page, pages)).toEqual([]);
  });
}

test("HQ's own Google accounts work, with nothing connected by hand", async ({
  page,
}) => {
  await page.goto("/test/mocks");
  const accounts = page.getByRole("region", { name: "Google sign-in" });
  for (const name of ["Sending", "Calendar", "Files"])
    await expect(
      accounts.getByText(new RegExp(`^${name} account, .+: works$`)),
      "it works. If someone ended its access there, press Give access again.",
    ).toBeVisible();
});
