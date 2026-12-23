// Leaving Events while its calendar is still loading, and Today on a crowded
// day. Runs apart from the other specs: it holds a table the Events page reads,
// and puts thirty events on today, which it takes away again.
import { inArray } from "drizzle-orm";
import { expect, test } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { events } from "../../server/db/schema.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { now } from "../../server/clock.ts";
import {
  asNewMember,
  clickReady,
  closeContext,
  expectAtDayStart,
  gridBlock,
  leftmost,
  main,
  makeCalendar,
  makeCalendarEvent,
  open,
  period,
  scrollerOf,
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
import { isPhone, needsDatabase, shot } from "./shell-helpers";
import { tag } from "./roster-helpers";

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

test("Confirm Today brings a crowded today back to its start after it was scrolled sideways", async ({
  browser,
}, testInfo) => {
  test.slow();
  const { timeZone } = await getChapterSettings(getDb());
  const today = formatChapterTime(now(), timeZone, "yyyy-MM-dd");
  const calendar = await makeCalendar();
  const crowd = `Crowd ${tag()}`;
  const made: string[] = [];
  const { context, page } = await asNewMember(browser, "Today");
  try {
    for (let i = 1; i <= 30; i++) {
      const event = await makeCalendarEvent({
        calendar,
        title: `${crowd} ${String(i).padStart(2, "0")}`,
        starts: `${today}T10:00`,
        ends: `${today}T11:00`,
      });
      made.push(event.id);
    }
    for (const view of isPhone(page) ? ["day"] : ["week", "day"]) {
      await open(page, view, today);
      const blocks = gridBlock(page, crowd);
      await expect(blocks).toHaveCount(30);
      await expectAtDayStart(page, blocks, `${view}: opens on today`);
      const across = (await scrollerOf(await leftmost(blocks), "x"))!;
      await across.evaluate((el) => (el.scrollLeft = el.scrollWidth));
      await clickReady(
        page.getByRole("button", { name: "Today", exact: true }),
      );
      await expectAtDayStart(page, blocks, `${view}: Today goes back to it`);
      await shot(page, testInfo, `today-again-${view}`);
    }
  } finally {
    if (made.length) {
      await getDb().delete(events).where(inArray(events.id, made));
    }
    await closeContext(context);
  }
});
