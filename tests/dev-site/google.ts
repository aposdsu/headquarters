import { expect, type Locator, type Page } from "@playwright/test";
import { SEED_PASSWORD } from "@/server/db/seed.ts";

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

export const connected = (scope: Page | Locator) =>
  scope.getByText("Connected", { exact: true });

/**
 * Connects one of HQ's own accounts on the mock's consent page, naming it
 * first, unless that's done already.
 */
export async function connectAccount(
  page: Page,
  name: "Calendar account" | "Files account",
  address: string,
): Promise<void> {
  const row = await namedAccount(page, name, address);
  const connect = row.getByRole("button", {
    name: /^(Continue with Google|Reconnect)$/,
  });
  await expect(connected(row).or(connect).first()).toBeVisible();
  if (await connected(row).isVisible()) return;
  await connect.click();
  await allow(page, address);
  await expect(connected(row)).toBeVisible();
}

/** Names HQ's calendar account, unless it's named already. Answers its row. */
export const calendarAccount = (page: Page, address: string) =>
  namedAccount(page, "Calendar account", address);

async function namedAccount(
  page: Page,
  name: string,
  address: string,
): Promise<Locator> {
  await page.goto("/settings/chapter/google");
  const field = page.getByRole("textbox", { name, exact: true });
  await expect(field).toBeVisible();
  if ((await field.inputValue()) !== address) {
    await field.fill(address);
    await page.getByRole("button", { name: "Save changes" }).click();
  }
  return page
    .getByRole("region", { name: "HQ's Google accounts" })
    .getByRole("listitem")
    .filter({ hasText: address });
}
