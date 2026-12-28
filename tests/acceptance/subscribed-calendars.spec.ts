import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { makeMember } from "./calendar-helpers";
import { openFilter } from "./events-calendar-helpers";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";
import {
  HOUR,
  memberIdOf,
  queuedReads,
  removeSubscribed,
  seedSubscribed,
  stored,
} from "./subscribed-calendar-helpers";

// Calendars from outside HQ on screen: on Events, on their settings page and
// removing one. Each test seeds its own calendar, seen by its own member, so
// nothing here calls Google. Finding and adding one is in
// subscribed-calendars.alone.spec.ts; reading from Google is in
// subscribed-calendars.test.ts.

needsDatabase();

const CALENDARS = "/settings/chapter/calendars";

test("Confirm a member sees a subscribed calendar's events on Events, read only, with no way to sign up", async ({
  context,
  page,
}, testInfo) => {
  const member = await makeMember();
  const calendar = await seedSubscribed(await memberIdOf(member.email));
  try {
    await signIn(context, member.email);
    await page.goto("/events?view=list");
    const row = page.getByRole("button", {
      name: new RegExp(
        `^${calendar.name}, subscribed calendar:.*${calendar.title}`,
      ),
    });
    await expect(row).toBeVisible();
    await expect(row).toContainText(`${calendar.name} calendar`);
    await expect(
      page.getByRole("link", { name: new RegExp(calendar.title) }),
    ).toHaveCount(0);

    await click(row);
    const popup = page.getByRole("dialog");
    await expect(popup).toContainText(calendar.title);
    await expect(popup).toContainText("Storm Hall");
    await expect(popup).toContainText(`${calendar.name} calendar · Subscribed`);
    await expect(popup).toContainText("Bring a friend.");
    await expect(popup).toContainText(
      "This event isn't run in the app, so there's nothing to sign up for here.",
    );
    await expect(
      popup.getByRole("button", { name: /sign up|waiting list|share/i }),
    ).toHaveCount(0);
    await expect(popup.getByRole("link", { name: /Open event/ })).toHaveCount(
      0,
    );
    await shot(page, testInfo, "subscribed-event");
    await page.keyboard.press("Escape");
    await expect(popup).toHaveCount(0);

    const filter = await openFilter(page);
    await expect(
      filter.getByRole("heading", { name: "Subscribed calendars" }),
    ).toBeVisible();
    await expect(
      filter.getByRole("checkbox", { name: new RegExp(calendar.name) }),
    ).toBeChecked();
    await expect(
      filter.getByRole("button", { name: `Share ${calendar.name} calendar` }),
    ).toHaveCount(0);
  } finally {
    await removeSubscribed(calendar.id);
  }
});

test("Confirm opening Events with a copy over 15 minutes old shows that copy at once and queues a background read", async ({
  context,
  page,
}) => {
  const member = await makeMember();
  const memberId = await memberIdOf(member.email);
  const fresh = await seedSubscribed(memberId, {
    readAt: new Date(Date.now() - 5 * 60_000),
  });
  const stale = await seedSubscribed(memberId, {
    readAt: new Date(Date.now() - 20 * 60_000),
  });
  try {
    await signIn(context, member.email);
    await page.goto("/events?view=list");
    for (const calendar of [fresh, stale])
      await expect(
        page.getByRole("button", { name: new RegExp(calendar.title) }),
      ).toBeVisible();
    await expect
      .poll(async () => (await queuedReads(stale.id)).length)
      .toBeGreaterThan(0);
    // The old copy's read is queued, so the recent one's would be by now.
    expect(await queuedReads(fresh.id)).toEqual([]);
  } finally {
    await removeSubscribed(fresh.id);
    await removeSubscribed(stale.id);
  }
});

test("Confirm a calendar HQ can't read says Can't read with when it last worked, and members still see the last copy", async ({
  browser,
  baseURL,
  context,
  page,
}, testInfo) => {
  const member = await makeMember();
  // Sunday, March 15 in the chapter's time zone.
  const calendar = await seedSubscribed(await memberIdOf(member.email), {
    readAt: new Date("2026-03-15T19:00:00Z"),
    readFailedAt: new Date(Date.now() - HOUR),
  });
  const theirs = await browser.newContext({ baseURL });
  try {
    await signIn(context, SEEDED.admin);
    await page.goto(CALENDARS);
    const row = page
      .getByRole("main")
      .getByRole("link", { name: new RegExp(calendar.name) });
    await expect(row).toContainText("Can't read");
    await expect(row).toContainText("Last read Sun, Mar 15");

    await click(row);
    await expect(page).toHaveURL(
      new RegExp(`${CALENDARS}/subscribed/${calendar.id}$`),
    );
    const main = page.getByRole("main");
    await expect(main).toContainText(
      "HQ can't read this calendar anymore. Its owner may have stopped sharing it with HQ or made it private. Members still see the events HQ read on Sun, Mar 15.",
    );
    await expect(main).toContainText("Last read Sun, Mar 15");
    await expect(main).toContainText(calendar.googleName);
    await expect(main.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(
      main.getByText(
        "Its events come from Google, so nobody edits them in the app.",
      ),
    ).toBeVisible();
    await expect(
      main.getByRole("heading", { name: "Who can edit" }),
    ).toHaveCount(0);
    await shot(page, testInfo, "cant-read");

    await signIn(theirs, member.email);
    const seen = await theirs.newPage();
    await seen.goto("/events?view=list");
    await expect(
      seen.getByRole("button", { name: new RegExp(calendar.title) }),
    ).toBeVisible();
  } finally {
    await theirs.close();
    await removeSubscribed(calendar.id);
  }
});

test("Confirm removing a subscribed calendar asks first, then deletes HQ's record and its copy of the events", async ({
  context,
  page,
}, testInfo) => {
  const calendar = await seedSubscribed(await memberIdOf(SEEDED.plain));
  try {
    await signIn(context, SEEDED.admin);
    await page.goto(`${CALENDARS}/subscribed/${calendar.id}`);
    await click(page.getByRole("button", { name: "Remove calendar…" }));
    const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));
    await expect(
      dialog.getByText(`Remove ${calendar.name} from HQ?`),
    ).toBeVisible();
    await expect(dialog).toContainText(
      "Its events leave everyone's calendar in HQ. Nothing changes in Google.",
    );
    await shot(page, testInfo, "remove-confirmation");
    expect((await stored(calendar.id)).events).toHaveLength(1);
    await click(dialog.getByRole("button", { name: "Remove calendar" }));
    await expect(page.getByText("Calendar removed.").first()).toBeVisible();
    await expect(page).toHaveURL(/\/settings\/chapter\/calendars$/);
    expect(await stored(calendar.id)).toEqual({ calendars: [], events: [] });
  } finally {
    await removeSubscribed(calendar.id);
  }
});
