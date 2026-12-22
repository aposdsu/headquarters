// Leaving Account while it's still loading, on the way back from the link that
// changes the sign-in email. Runs apart from the other specs: it holds a table
// that signing in and confirming links read.
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import {
  clickMenu,
  holdPage,
  lockTable,
  noPopups,
  twoFrames,
} from "./held-navigation-helpers";
import { needsDatabase } from "./shell-helpers";
import { makeWithPassword } from "./sign-in-email-change-helpers";

needsDatabase();
test.use({ serviceWorkers: "block" });

test("Confirm a menu item clicked before Account has loaded after an email change is where the member stays", async ({
  page,
  context,
}) => {
  const member = await makeWithPassword("Changed");
  await signIn(context, member.email);
  await noPopups(page);
  const events = await holdPage(page, "/events");
  await page.goto("/");
  // Account's content reads the waiting email change from this table.
  const verification = await lockTable("verification");
  try {
    // Not goto, which would check the page's accessibility while half of it
    // is still to come.
    await page.evaluate(
      (address) => window.location.assign(address),
      "/settings/account?email=changed",
    );
    await expect(page).toHaveURL(/\/settings\/account\?email=changed$/);
    const toast = page.getByText("Email changed.", { exact: true });
    await clickMenu(page, "Events");
    await expect
      .poll(events.asked, { message: "Events is asked for" })
      .toBeGreaterThan(0);
    await expect(toast, "Account is still loading at the click").toHaveCount(0);

    await verification.release();
    await expect(toast, "Account arrives before Events does").toBeVisible();
    await twoFrames(page);
    events.release();

    await expect(page).toHaveURL(/\/events(\?|$)/);
    await expect(
      page.getByRole("heading", { name: "Events", level: 1 }),
    ).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page).toHaveURL(/\/events(\?|$)/);
  } finally {
    await verification.release();
  }
});
