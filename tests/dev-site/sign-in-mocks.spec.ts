import { expect, test, type Page } from "@playwright/test";
import { SEED_PASSWORD } from "@/server/db/seed.ts";
import { allow, menu, signIn } from "./google";

// Connecting Google accounts with no outside account at all: HQ sends the
// browser to the mock's own consent page, and everything after it is answered
// by the mocks. It connects accounts of the made-up chapter, so it runs on a
// throwaway copy and never on the dev site itself.

const MEMBER = "casey.patel@example.test";
/** Connecting a calendar is still only for the made-up chapter's Testers. */
const TESTER = "sam.okafor@example.test";
const STOPPED =
  "Google Calendar stopped working. Reconnect it to see your own events.";

async function endAccess(page: Page, email: string) {
  await page.goto("/test/mocks");
  const end = page
    .getByRole("region", { name: "Google sign-in" })
    .getByRole("button", { name: `End access for ${email}` });
  await end.click();
  await expect(end).toHaveCount(0);
}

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
  await signIn(page, TESTER);
  await page.goto(settings);
  await page.getByRole("button", { name: "Connect Google Calendar" }).click();
  await allow(page, TESTER, ["See the events on your calendars"]);
  await expect(page.getByText(STOPPED)).toBeVisible();

  await page.getByRole("button", { name: "Reconnect" }).click();
  await allow(page, TESTER);
  await expect(page.getByRole("switch", { name: "Classes" })).toBeChecked();
  await expect(page.getByText(STOPPED)).toHaveCount(0);

  await endAccess(page, TESTER);
  await page.goto(settings);
  await expect(page.getByText(STOPPED)).toBeVisible();
});
