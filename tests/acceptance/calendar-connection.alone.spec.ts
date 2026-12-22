// Leaving Settings, Google Calendar while it's still loading, on the way back
// from connecting. Runs apart from the other specs: it holds a table the page
// reads.
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { connect, makeMember } from "./calendar-helpers";
import {
  clickMenu,
  holdPage,
  lockTable,
  noPopups,
  twoFrames,
} from "./held-navigation-helpers";
import { needsDatabase, shot } from "./shell-helpers";

needsDatabase();
test.use({ serviceWorkers: "block" });

test("Confirm a menu item clicked while Google Calendar settings load after connecting is where the member stays, and Connected still shows", async ({
  page,
  context,
}, testInfo) => {
  const member = await makeMember();
  await connect(member.userId, member.address);
  await signIn(context, member.email);
  await noPopups(page);
  const events = await holdPage(page, "/events");
  await page.goto("/");
  // Only the page's own content reads this table, not the menu around it.
  const hidden = await lockTable("hidden_calendars");
  try {
    // Not goto, which would check the page's accessibility while half of it
    // is still to come.
    await page.evaluate(
      (address) => window.location.assign(address),
      "/settings/google-calendar?connected=1",
    );
    await expect(page).toHaveURL(/\/settings\/google-calendar\?connected=1$/);
    const loading = page.locator("main [aria-busy]").filter({ visible: true });
    await expect(loading.first()).toBeVisible();
    await expect(
      page
        .getByRole("navigation")
        .getByRole("link", { name: /^Events\b/ })
        .filter({ visible: true })
        .first(),
      "the menu is on screen while the page loads",
    ).toBeVisible();
    const toast = page.getByText("Connected.", { exact: true });

    await clickMenu(page, "Events");
    await expect
      .poll(events.asked, { message: "Events is asked for" })
      .toBeGreaterThan(0);
    await expect(toast, "the page is still loading at the click").toHaveCount(
      0,
    );

    await hidden.release();
    await expect(toast, "the page arrives before Events does").toBeVisible();
    await twoFrames(page);
    events.release();

    await expect(page).toHaveURL(/\/events(\?|$)/);
    await expect(
      page.getByRole("heading", { name: "Events", level: 1 }),
    ).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page).toHaveURL(/\/events(\?|$)/);
    await shot(page, testInfo, "stayed-on-events");
  } finally {
    await hidden.release();
  }
});
