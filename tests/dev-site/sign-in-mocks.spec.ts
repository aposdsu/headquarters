import { expect, test, type Locator, type Page } from "@playwright/test";
import { SEED_PASSWORD } from "@/server/db/seed.ts";

// Connecting Google accounts with no outside account at all: HQ sends the
// browser to the mock's own consent page, and everything after it is answered
// by the mocks. It connects accounts of the made-up chapter, so it runs on a
// throwaway copy and never on the dev site itself. Last by name, because one of
// HQ's own accounts loses its access here.

const MEMBER = "casey.patel@example.test";
const ADMIN = "riley.nguyen@example.test";
const HQ_CALENDAR = "hq-calendar@example.test";
const STOPPED =
  "Google Calendar stopped working. Reconnect it to see your own events.";

const menu = (page: Page) => page.getByRole("navigation", { name: "Menu" });

async function signIn(page: Page, email: string) {
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(SEED_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(menu(page)).toBeVisible({ timeout: 30_000 });
}

/** Allows on the mock's consent page, as `email`, with these boxes unticked. */
async function allow(page: Page, email: string, unticked: string[] = []) {
  await page.waitForURL((url) => url.pathname === "/test/mocks/google");
  await expect(page.getByText("This is a mock, not Google.")).toBeVisible();
  await expect(page.locator("input[type=password]")).toHaveCount(0);
  await page.getByRole("radio", { name: email }).check();
  for (const name of unticked)
    await page.getByRole("checkbox", { name }).uncheck();
  await page.getByRole("button", { name: "Allow" }).click();
  await page.waitForURL((url) => !/^\/(test|api)\//.test(url.pathname));
}

async function endAccess(page: Page, email: string) {
  await page.goto("/test/mocks");
  const end = page
    .getByRole("region", { name: "Google sign-in" })
    .getByRole("button", { name: `End access for ${email}` });
  await end.click();
  await expect(end).toHaveCount(0);
}

const connected = (scope: Page | Locator) =>
  scope.getByText("Connected", { exact: true });

test("Confirm a member connects Google and signs in with it", async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page, MEMBER);
  await page.goto("/settings/account");
  const box = page.getByRole("region", { name: "Sign in with Google" });
  await box.getByRole("button", { name: "Continue with Google" }).click();
  const dialog = page.getByRole("dialog", { name: "Connect Google sign-in" });
  await dialog.getByLabel("Password", { exact: true }).fill(SEED_PASSWORD);
  await dialog.getByRole("button", { name: "Continue", exact: true }).click();
  await allow(page, MEMBER);
  await expect(box.getByText(MEMBER)).toBeVisible();

  const elsewhere = await browser.newContext({ baseURL });
  try {
    const signedOut = await elsewhere.newPage();
    await signedOut.goto("/");
    await signedOut
      .getByRole("button", { name: "Sign in with Google" })
      .click();
    await allow(signedOut, MEMBER);
    await expect(menu(signedOut)).toBeVisible({ timeout: 30_000 });
  } finally {
    await elsewhere.close();
  }
});

test("Confirm a member who unticks a permission is told their calendar doesn't work, and sees it disconnected when they end access later", async ({
  page,
}) => {
  const settings = "/settings/google-calendar";
  await signIn(page, MEMBER);
  await page.goto(settings);
  await page.getByRole("button", { name: "Connect Google Calendar" }).click();
  await allow(page, MEMBER, ["See the events on your calendars"]);
  await expect(page.getByText(STOPPED)).toBeVisible();

  await page.getByRole("button", { name: "Reconnect" }).click();
  await allow(page, MEMBER);
  await expect(page.getByRole("switch", { name: "Classes" })).toBeChecked();
  await expect(page.getByText(STOPPED)).toHaveCount(0);

  await endAccess(page, MEMBER);
  await page.goto(settings);
  await expect(page.getByText(STOPPED)).toBeVisible();
});

test("Confirm an admin connects the calendar account through the mock's consent page, and a box left unticked is refused", async ({
  page,
}) => {
  await signIn(page, ADMIN);
  await page.goto("/settings/chapter/google");
  await page
    .getByRole("textbox", { name: "Calendar account", exact: true })
    .fill(HQ_CALENDAR);
  await page.getByRole("button", { name: "Save changes" }).click();
  const row = page
    .getByRole("region", { name: "HQ's Google accounts" })
    .getByRole("listitem")
    .filter({ hasText: HQ_CALENDAR });
  const connect = row.getByRole("button", { name: "Continue with Google" });
  await connect.click();
  await allow(page, HQ_CALENDAR, ["Choose who can see this account's"]);
  await expect(
    page.getByRole("main").getByRole("alert").filter({ hasText: "ticked" }),
  ).toBeVisible();

  await connect.click();
  await allow(page, HQ_CALENDAR);
  await expect(connected(row)).toBeVisible();
  // The chapter's calendars have no mock yet, so HQ stops trying them.
  await endAccess(page, HQ_CALENDAR);
});
