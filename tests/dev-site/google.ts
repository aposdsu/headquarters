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

/** Names HQ's calendar account, unless it's named already. Answers its row. */
export async function calendarAccount(
  page: Page,
  address: string,
): Promise<Locator> {
  await page.goto("/settings/chapter/google");
  const field = page.getByRole("textbox", {
    name: "Calendar account",
    exact: true,
  });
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
