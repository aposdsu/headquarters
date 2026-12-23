// Leaving Members while its list is still loading. Runs apart from the other
// specs: it holds a table the Members list reads.
import { expect, test } from "../support/test";
import { asNewMember, closeContext } from "./events-calendar-helpers";
import {
  clickMenu,
  holdPage,
  lockTable,
  markLoading,
  noPopups,
  showAsRestored,
  twoFrames,
} from "./held-navigation-helpers";
import { openTab, viewChoice } from "./roster-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";

needsDatabase();
test.use({ serviceWorkers: "block" });

test("Confirm a menu item clicked while the member list loads is where the member stays, and Back then shows the list with its view in the address", async ({
  browser,
}, testInfo) => {
  const { context, page } = await asNewMember(browser, "Wanderer");
  let answers: Awaited<ReturnType<typeof lockTable>> | undefined;
  try {
    await noPopups(page);
    const announcements = await holdPage(page, "/announcements");
    await page.goto("/");
    // The list reads this table, and the menu around it doesn't.
    answers = await lockTable("profile_answers");
    await clickMenu(page, "Members");
    await expect(page).toHaveURL(/\/members$/);
    const loading = await markLoading(page);

    const before = await clickMenu(page, "Announcements", announcements.asked);
    await expect
      .poll(announcements.asked, {
        message: "the click asks for Announcements",
      })
      .toBeGreaterThan(before);
    await expect(
      loading,
      "the list is still loading at the click",
    ).not.toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe("/members");

    await answers.release();
    await expect(
      loading,
      "the list arrives before Announcements does",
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
    await expect(page).toHaveURL(/\/members\?(.*&)?view=(list|cards)(&|$)/);
    await expect(
      page.getByRole("heading", { name: "Members", level: 1 }),
    ).toBeVisible();
    await expect(
      page.getByRole("searchbox", { name: "Search members" }),
    ).toBeVisible();
    await shot(page, testInfo, "back-on-members");
  } finally {
    await answers?.release();
    await closeContext(context);
  }
});

test("Confirm Members restored by the browser after the member had clicked away puts its view in the address, and keeps it up to date", async ({
  browser,
}, testInfo) => {
  const { context, page } = await asNewMember(browser, "Returner");
  let answers: Awaited<ReturnType<typeof lockTable>> | undefined;
  // Never let through: a restored page has given up on the move it was making.
  let announcements: Awaited<ReturnType<typeof holdPage>> | undefined;
  try {
    await noPopups(page);
    announcements = await holdPage(page, "/announcements");
    await page.goto("/");
    answers = await lockTable("profile_answers");
    await clickMenu(page, "Members");
    await expect(page).toHaveURL(/\/members$/);
    const loading = await markLoading(page);
    const before = await clickMenu(page, "Announcements", announcements.asked);
    await expect
      .poll(announcements.asked, {
        message: "the click asks for Announcements",
      })
      .toBeGreaterThan(before);
    await expect(
      loading,
      "the list is still loading at the click",
    ).not.toHaveCount(0);
    await answers.release();
    await expect(loading).toHaveCount(0);
    await twoFrames(page);
    await expect(page, "the address is left alone").toHaveURL(/\/members$/);

    await showAsRestored(page);
    await expect(page).toHaveURL(/\/members\?(.*&)?view=list(&|$)/);
    await click(viewChoice(page, "Cards"));
    await expect(page).toHaveURL(/[?&]view=cards(&|$)/);
    await openTab(page, /^Officers/);
    await expect(page).toHaveURL(/[?&]tab=officers(&|$)/);
    await expect(page).toHaveURL(/[?&]view=cards(&|$)/);
    await shot(page, testInfo, "restored-members");
  } finally {
    await answers?.release();
    announcements?.release();
    await closeContext(context);
  }
});
