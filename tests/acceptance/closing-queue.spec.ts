import { eq } from "drizzle-orm";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  eventAttendance,
  eventSignUps,
  events,
} from "../../server/db/schema.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import { fromWallClock } from "../../server/events.ts";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  DAY,
  MAIN,
  close,
  day,
  giveCloseEvents,
  makeEvent,
  openAs,
  order,
  person,
  eventRow,
  eventsToClose,
  tag,
  tasksAs,
} from "./closing-queue-helpers";

// Events to close: a section of the Requirements page (/tasks), under Tasks,
// listing ended events nobody has closed, oldest first. Who can close is in
// closing.test.ts. Approving closed events is on Approvals (approvals.spec.ts).
//
// What the tests expect that the design gives no exact accessible name for:
// - a row is one link whose text holds the whole line, at every width, and the
//   section has no table;
// - the section's title is a heading "Events to close" with its counter next to
//   it; with the Mine and All tabs the title has no counter and the tabs carry
//   them;
// - a row opens /events/<id>/close on phones (the panel is in
//   details-panel-closing-queue.spec.ts).

needsDatabase();

const heading = (page: import("@playwright/test").Page) =>
  page.getByRole("heading", { name: /^Events to close/ });

test("Confirm Requirements lists a member's ended, unclosed events under Events to close, oldest first, with how long each has waited, and leaves out events still to come and cancelled ones", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const owner = await person(`Owner${t}`);
  const newest = await makeEvent({
    title: `Queue ${t} newest`,
    endedDaysAgo: 2.1,
    organiserId: owner.id,
  });
  const oldest = await makeEvent({
    title: `Queue ${t} oldest`,
    endedDaysAgo: 5.1,
    organiserId: owner.id,
  });
  const middle = await makeEvent({
    title: `Queue ${t} middle`,
    endedDaysAgo: 3.1,
    organiserId: owner.id,
  });
  const upcoming = await makeEvent({
    title: `Queue ${t} upcoming`,
    endedDaysAgo: -3,
    organiserId: owner.id,
  });
  const cancelled = await makeEvent({
    title: `Queue ${t} cancelled`,
    endedDaysAgo: 4.1,
    organiserId: owner.id,
  });
  await getDb()
    .update(events)
    .set({ cancelledAt: new Date() })
    .where(eq(events.id, cancelled.id));

  const page = await tasksAs(browser, owner);
  await expect(
    page.getByRole("heading", { name: "Requirements", level: 1 }),
  ).toBeVisible();
  const ids = [newest, oldest, middle, upcoming, cancelled].map((e) => e.id);
  await expect
    .poll(() => order(page, ids, eventsToClose))
    .toEqual([oldest.id, middle.id, newest.id]);
  await expect(eventsToClose(page).getByText(upcoming.title)).toHaveCount(0);
  await expect(eventsToClose(page).getByText(cancelled.title)).toHaveCount(0);

  await expect(eventRow(page, newest.title)).toContainText("2 days");
  await expect(eventRow(page, middle.title)).toContainText("3 days");
  await expect(eventRow(page, oldest.title)).toContainText("5 days");
  await expect(eventRow(page, oldest.title)).toContainText(
    day(oldest.endedAt, oldest.timeZone),
  );

  // The counter sits in the section header beside "Events to close".
  await expect(heading(page).locator("xpath=..")).toContainText(
    /Events to close\s*3/,
  );
  await shot(page, testInfo, "events-to-close-oldest-first");
});

test("Confirm each Events to close row shows when it ended, how long it has waited, how many are on the list and how many sent attendance, and opens the Close event page", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const owner = await person(`Owner${t}`);
  const event = await makeEvent({
    title: `Queue ${t} line`,
    endedDaysAgo: 2.1,
    organiserId: owner.id,
  });
  const quiet = await makeEvent({
    title: `Queue ${t} quiet`,
    endedDaysAgo: 2.2,
    organiserId: owner.id,
  });
  const members = await Promise.all(
    [1, 2, 3].map((n) => person(`Listed${n}${t}`)),
  );
  for (const m of members) {
    await getDb()
      .insert(eventSignUps)
      .values({ eventId: event.id, memberId: m.id });
    await getDb()
      .insert(eventSignUps)
      .values({ eventId: quiet.id, memberId: m.id });
  }
  await getDb().insert(eventAttendance).values({
    eventId: event.id,
    memberId: members[0]!.id,
    summary: "Came at 10",
  });

  const page = await tasksAs(browser, owner);
  const ended = day(event.endedAt, event.timeZone);
  await expect(eventRow(page, event.title)).toContainText(
    `Ended ${ended} · waiting 2 days · 3 on the list · 1 sent attendance`,
  );
  // The last part only shows when someone sent attendance.
  await expect(eventRow(page, quiet.title)).toContainText("3 on the list");
  await expect(eventRow(page, quiet.title)).not.toContainText(
    "sent attendance",
  );

  await click(eventRow(page, event.title));
  if (isPhone(page)) {
    await expect(page).toHaveURL(new RegExp(`/events/${event.id}/close$`));
    await expect(
      page.getByRole("heading", { name: "Close event", level: 1 }),
    ).toBeVisible();
  } else {
    await expect(page).toHaveURL(new RegExp(`event=${event.id}`));
    await expect(page.getByRole("dialog")).toBeVisible();
  }
  await shot(page, testInfo, "events-to-close-row");
});

test("Confirm Events to close is one box of link rows at every width, not a table", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const owner = await person(`Owner${t}`);
  await makeEvent({
    title: `Queue ${t} table`,
    endedDaysAgo: 2.1,
    organiserId: owner.id,
  });
  const page = await tasksAs(browser, owner);
  await expect(eventsToClose(page).getByRole("table")).toHaveCount(0);
  await expect(eventRow(page, `Queue ${t} table`)).toBeVisible();
  await expect(
    MAIN(page).getByRole("columnheader", { name: "Waiting" }),
  ).toHaveCount(0);
  await shot(page, testInfo, "events-to-close-layout");
});

test("Confirm an event that has waited more than 7 days is marked Overdue and one that has waited less is not", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const owner = await person(`Owner${t}`);
  const late = await makeEvent({
    title: `Queue ${t} late`,
    endedDaysAgo: 9.1,
    organiserId: owner.id,
  });
  const fresh = await makeEvent({
    title: `Queue ${t} fresh`,
    endedDaysAgo: 6.1,
    organiserId: owner.id,
  });
  const page = await tasksAs(browser, owner);
  await expect(eventRow(page, late.title)).toContainText("Overdue");
  await expect(eventRow(page, late.title)).toContainText("9 days");
  await expect(eventRow(page, fresh.title)).not.toContainText("Overdue");
  await shot(page, testInfo, "events-to-close-overdue");
});

test("Confirm an event is gone from Events to close after it is closed and the page reloads", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const owner = await person(`Owner${t}`);
  const keep = await makeEvent({
    title: `Queue ${t} keep`,
    endedDaysAgo: 3.1,
    organiserId: owner.id,
  });
  const done = await makeEvent({
    title: `Queue ${t} done`,
    endedDaysAgo: 4.1,
    organiserId: owner.id,
  });
  const page = await tasksAs(browser, owner);
  await expect(eventRow(page, done.title)).toBeVisible();

  await close(done.id, owner.id, 0, true);
  await page.reload();
  await expect(eventRow(page, keep.title)).toBeVisible();
  await expect(eventsToClose(page).getByText(done.title)).toHaveCount(0);
  await shot(page, testInfo, "events-to-close-closed-gone");
});

test("Confirm a chair sees the events they chair under Events to close, and nobody sees an event they can't close", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const owner = await person(`Owner${t}`);
  const chair = await person(`Chair${t}`);
  const stranger = await person(`Stranger${t}`);
  const chaired = await makeEvent({
    title: `Queue ${t} chaired`,
    endedDaysAgo: 3.1,
    organiserId: owner.id,
    chairIds: [chair.id],
  });
  const theirs = await makeEvent({
    title: `Queue ${t} theirs`,
    endedDaysAgo: 3.2,
    organiserId: stranger.id,
  });

  const chairPage = await tasksAs(browser, chair);
  await expect(eventRow(chairPage, chaired.title)).toBeVisible();
  await expect(eventsToClose(chairPage).getByText(theirs.title)).toHaveCount(0);

  const strangerPage = await tasksAs(browser, stranger);
  await expect(eventRow(strangerPage, theirs.title)).toBeVisible();
  await expect(
    eventsToClose(strangerPage).getByText(chaired.title),
  ).toHaveCount(0);
  await shot(strangerPage, testInfo, "events-to-close-only-yours");
});

test("Confirm a member with no event to close sees no Events to close section, and someone who can close any event sees it empty under Mine", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const owner = await person(`Owner${t}`);
  await makeEvent({
    title: `Queue ${t} later`,
    endedDaysAgo: -3,
    organiserId: owner.id,
  });
  const plain = await openAs(browser, owner, "/tasks");
  await expect(
    plain.getByRole("heading", { name: "Requirements", level: 1 }),
  ).toBeVisible();
  await expect(heading(plain)).toHaveCount(0);

  const holder = await person(`Holder${t}`);
  await giveCloseEvents(holder.id);
  const page = await tasksAs(browser, holder);
  await click(page.getByRole("tab", { name: /^Mine/ }));
  await expect(
    eventsToClose(page).getByText("No events waiting to be closed."),
  ).toBeVisible();
  await shot(page, testInfo, "events-to-close-empty");
});

test("Confirm someone who can close any event gets All and Mine tabs, All first and open, Mine holding the events they organise or chair and All holding everyone's, and others get no such tabs", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const holder = await person(`Holder${t}`);
  await giveCloseEvents(holder.id);
  const other = await person(`Other${t}`);
  const mine = await makeEvent({
    title: `Queue ${t} mine`,
    endedDaysAgo: 3.1,
    organiserId: holder.id,
  });
  const chaired = await makeEvent({
    title: `Queue ${t} chaired`,
    endedDaysAgo: 3.2,
    organiserId: other.id,
    chairIds: [holder.id],
  });
  const notMine = await makeEvent({
    title: `Queue ${t} notmine`,
    endedDaysAgo: 3.3,
    organiserId: other.id,
  });

  const page = await tasksAs(browser, holder);
  const mineTab = page.getByRole("tab", { name: /^Mine/ });
  const allTab = page.getByRole("tab", { name: /^All/ });
  await expect(allTab).toBeVisible();
  await expect(mineTab).toBeVisible();
  await expect(allTab).toHaveAttribute("aria-selected", "true");
  const [allBox, mineBox] = [
    (await allTab.boundingBox())!,
    (await mineTab.boundingBox())!,
  ];
  expect(allBox.x).toBeLessThan(mineBox.x);
  await expect(eventRow(page, notMine.title)).toBeVisible();

  await click(mineTab);
  await expect(eventRow(page, mine.title)).toBeVisible();
  await expect(eventRow(page, chaired.title)).toBeVisible();
  await expect(eventsToClose(page).getByText(notMine.title)).toHaveCount(0);

  await click(allTab);
  await expect(eventRow(page, notMine.title)).toBeVisible();
  await expect(eventRow(page, mine.title)).toBeVisible();
  await shot(page, testInfo, "events-to-close-all-and-mine");

  // Someone who can close only their own events sees one list and no such tabs.
  const otherPage = await tasksAs(browser, other);
  await expect(otherPage.getByRole("tab", { name: /^Mine/ })).toHaveCount(0);
  await expect(otherPage.getByRole("tab", { name: /^All/ })).toHaveCount(0);
  await expect(eventRow(otherPage, notMine.title)).toBeVisible();
});

test("Confirm with the All and Mine tabs the Events to close title has no counter and each tab has one", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const closer = await person(`Closer${t}`);
  await giveCloseEvents(closer.id);
  const event = await makeEvent({
    title: `Queue ${t} untitled`,
    endedDaysAgo: 2.1,
    organiserId: closer.id,
  });

  const page = await tasksAs(browser, closer);
  await expect(heading(page)).toHaveText(/^Events to close$/);
  for (const tab of ["Mine", "All"]) {
    await click(page.getByRole("tab", { name: new RegExp(`^${tab}`) }));
    await expect(eventRow(page, event.title)).toBeVisible();
  }
  await expect(page.getByRole("tab", { name: /^Mine/ })).toHaveText(
    /^Mine\s*1$/,
  );
  await expect(page.getByRole("tab", { name: /^All/ })).toHaveText(
    /^All\s*[\d,]+$/,
  );
  await shot(page, testInfo, "events-to-close-tab-counters");
});

test("Confirm an event that ended at exactly midnight shows the day it was on, not the next day, under Events to close", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const owner = await person(`Owner${t}`);
  const { timeZone } = await getChapterSettings(getDb());
  const someDayAgo = formatChapterTime(
    new Date(Date.now() - 3 * DAY),
    timeZone,
    "yyyy-MM-dd",
  );
  const midnight = fromWallClock(`${someDayAgo}T00:00`, timeZone);
  const event = await makeEvent({
    title: `Queue ${t} midnight`,
    // A second past, so it can't round down into the day before; the form's
    // times are to the minute, so it still ends at 12:00 AM.
    endedDaysAgo: (Date.now() - midnight.getTime() - 1000) / DAY,
    organiserId: owner.id,
  });
  const dayOfIt = day(new Date(midnight.getTime() - 1), timeZone);

  const page = await tasksAs(browser, owner);
  const row = eventRow(page, event.title);
  await expect(row).toContainText(`Ended ${dayOfIt} ·`);
  await expect(row).not.toContainText(day(midnight, timeZone));
  await shot(page, testInfo, "events-to-close-ended-at-midnight");
});

test("Confirm the old Closing queue address goes to Requirements for a member with events to close", async ({
  browser,
}) => {
  const t = tag();
  const owner = await person(`Owner${t}`);
  await makeEvent({
    title: `Queue ${t} redirect`,
    endedDaysAgo: 2.1,
    organiserId: owner.id,
  });
  const page = await openAs(browser, owner, "/closing-queue");
  await expect(page).toHaveURL(/\/tasks(\?|$)/);
  await expect(eventRow(page, `Queue ${t} redirect`)).toBeVisible();
});

test("Confirm the old Closing queue address goes to Requirements for a member with nothing to approve, and shows no Closing queue page", async ({
  browser,
}) => {
  const t = tag();
  const member = await person(`Plain${t}`);
  const page = await openAs(browser, member, "/closing-queue");
  await expect(page).toHaveURL(/\/tasks(\?|$)/);
  await expect(
    page.getByRole("heading", { name: "Requirements", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Waiting to be closed" }),
  ).toHaveCount(0);
});
