// Leaving Events while its calendar is still loading. Runs apart from the
// other specs: it holds a table the Events page reads.
import { expect, test } from "../support/test";
import {
  asNewMember,
  closeContext,
  main,
  period,
} from "./events-calendar-helpers";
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

test("Confirm a menu item clicked while the calendar loads is where the member stays, and Back then shows Events with its view and date", async ({
  browser,
}, testInfo) => {
  const { context, page } = await asNewMember(browser, "Leaver");
  let views: Awaited<ReturnType<typeof lockTable>> | undefined;
  try {
    await noPopups(page);
    const announcements = await holdPage(page, "/announcements");
    await page.goto("/");
    // Only the calendar's content reads this table.
    views = await lockTable("member_calendar_views");
    await clickMenu(page, "Events");
    await expect(page).toHaveURL(/\/events$/);
    await expect(
      page.getByRole("heading", { name: "Events", level: 1 }),
    ).toBeVisible();

    await clickMenu(page, "Announcements");
    await expect
      .poll(announcements.asked, { message: "Announcements is asked for" })
      .toBeGreaterThan(0);
    // Found even behind a menu that's still closing.
    const calendar = page.getByRole("region", {
      name: "Calendar",
      includeHidden: true,
    });
    await expect(
      calendar,
      "the calendar is still loading at the click",
    ).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe("/events");

    await views.release();
    await expect(
      calendar,
      "the calendar arrives before Announcements does",
    ).toBeVisible();
    await twoFrames(page);
    announcements.release();

    await expect(page).toHaveURL(/\/announcements$/);
    await expect(
      page.getByRole("heading", { name: "Announcements", level: 1 }),
    ).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page).toHaveURL(/\/announcements$/);
    await shot(page, testInfo, "stayed-on-announcements");

    await page.goBack();
    await expect(page).toHaveURL(/\/events\?/);
    await expect(page).toHaveURL(/[?&]view=(list|day|week|month)(&|$)/);
    await expect(page).toHaveURL(/[?&]date=\d{4}-\d{2}-\d{2}(&|$)/);
    await expect(main(page)).toBeVisible();
    await expect(period(page)).toBeVisible();
    await shot(page, testInfo, "back-on-events");
  } finally {
    await views?.release();
    await closeContext(context);
  }
});
