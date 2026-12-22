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
  markLoading,
  noPopups,
  showAsRestored,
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

    const loading = await markLoading(page);
    const before = await clickMenu(page, "Announcements", announcements.asked);
    await expect
      .poll(announcements.asked, {
        message: "the click asks for Announcements",
      })
      .toBeGreaterThan(before);
    await expect(
      loading,
      "the calendar is still loading at the click",
    ).not.toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe("/events");

    await views.release();
    await expect(
      loading,
      "Events' content arrives before Announcements does",
    ).toHaveCount(0);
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

test("Confirm Events restored by the browser after the member had clicked away shows its calendar and puts its view and date in the address", async ({
  browser,
}, testInfo) => {
  const { context, page } = await asNewMember(browser, "Returner");
  let views: Awaited<ReturnType<typeof lockTable>> | undefined;
  // Never let through: a restored page has given up on the move it was making.
  let announcements: Awaited<ReturnType<typeof holdPage>> | undefined;
  try {
    await noPopups(page);
    announcements = await holdPage(page, "/announcements");
    await page.goto("/");
    views = await lockTable("member_calendar_views");
    await clickMenu(page, "Events");
    await expect(page).toHaveURL(/\/events$/);
    const loading = await markLoading(page);
    const before = await clickMenu(page, "Announcements", announcements.asked);
    await expect
      .poll(announcements.asked, {
        message: "the click asks for Announcements",
      })
      .toBeGreaterThan(before);
    await expect(
      loading,
      "the calendar is still loading at the click",
    ).not.toHaveCount(0);
    await views.release();
    await expect(loading).toHaveCount(0);
    await twoFrames(page);
    await expect(page, "the address is left alone").toHaveURL(/\/events$/);

    await showAsRestored(page);
    await expect(page).toHaveURL(/\/events\?/);
    await expect(page).toHaveURL(/[?&]view=(list|day|week|month)(&|$)/);
    await expect(page).toHaveURL(/[?&]date=\d{4}-\d{2}-\d{2}(&|$)/);
    await expect(main(page)).toBeVisible();
    await expect(period(page)).toBeVisible();
    await shot(page, testInfo, "restored-events");
  } finally {
    await views?.release();
    announcements?.release();
    await closeContext(context);
  }
});
