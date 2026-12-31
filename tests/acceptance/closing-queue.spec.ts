import { randomUUID } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  eventAttendance,
  eventAttendanceDecisions,
  eventChairs,
  eventSignUps,
  events,
  grants,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import { createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import { fromWallClock } from "../../server/events.ts";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { THIS_TERM, makeMember } from "./roster-helpers";
import { execMemberId } from "./events-helpers";

// The closing queue, screens: /closing-queue lists ended events nobody has closed,
// oldest first, and the closed events waiting for a second approval. Who can close
// and who can approve is in closing.test.ts.
//
// SHARED STATE: every test makes its own members and events, with a tag in each
// title. Someone who can close every event also sees every other test's events, so
// a test with such a member finds its own rows by tag and never counts. The exact
// counters are asserted for members who only organise or chair their own events.
//
// Closed and approved states are written straight into the events row
// (closed_at, closed_by_member_id, close_approved_at), because they are the
// state the queue reads.
//
// What the tests expect that the design gives no exact accessible name for:
// - a row on phones is one link whose text holds the whole line; on desktop the
//   table has a link named by the event's title and a row named by its cells;
// - a box header is a heading with its counter next to it ("Closed events to
//   approve"; "Waiting to be closed" too, for someone with no Mine and All tabs);
// - with the tabs, the box has no header and is a region named "Waiting to be
//   closed";
// - a row opens /events/<id>/close.

needsDatabase();

const tag = () => randomUUID().slice(0, 6);
const DAY = 24 * 60 * 60_000;
const MAIN = (page: Page) => page.getByRole("main");

type Who = { id: string; email: string; lastName: string };

async function person(lastName: string): Promise<Who> {
  const m = await makeMember({ lastName, signIn: true });
  return { id: m.id, email: m.email, lastName };
}

/** Gives a member the permission "Close events" and nothing else, this term. */
async function giveCloseEvents(memberId: string) {
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Closer ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "close-events" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId });
}

async function service(t: string) {
  const r = await createRequirement(
    getDb(),
    { memberId: await execMemberId() },
    { name: `Queue ${t}`, kind: "hours" },
  );
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data.id;
}

/**
 * An event that ended `endedDaysAgo` days ago (a negative number is still to
 * come). `endedAt` is its last moment, a millisecond before the end as saved,
 * to the minute, so an end at midnight counts as the day before.
 */
async function makeEvent(input: {
  title: string;
  endedDaysAgo: number;
  organiserId: string;
  chairIds?: string[];
}) {
  const { timeZone } = await getChapterSettings(getDb());
  const ends = Date.now() - input.endedDaysAgo * DAY;
  const wall = (ms: number) =>
    formatChapterTime(new Date(ms), timeZone, "yyyy-MM-dd'T'HH:mm");
  const made = await createEvent(
    getDb(),
    { memberId: await execMemberId() },
    {
      title: input.title,
      starts: wall(ends - 2 * 60 * 60_000),
      ends: wall(ends),
      locations: [{ text: "Mission Bay" }],
      organiserId: input.organiserId,
      attendCredit: [{ requirementId: await service(tag()), credit: "1h" }],
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const id = made.data.id as string;
  for (const memberId of input.chairIds ?? []) {
    await getDb().insert(eventChairs).values({ eventId: id, memberId });
  }
  const endedAt = new Date(fromWallClock(wall(ends), timeZone).getTime() - 1);
  return { id, title: input.title, endedAt, timeZone };
}

/** Writes the closed state the queue reads, and returns when it says it closed. */
async function close(
  eventId: string,
  by: string,
  daysAgo: number,
  approved = false,
) {
  const at = new Date(Date.now() - daysAgo * DAY);
  await getDb()
    .update(events)
    .set({
      closedAt: at,
      closedByMemberId: by,
      closeApprovedAt: approved ? at : null,
    })
    .where(eq(events.id, eventId));
  return at;
}

async function reopen(eventId: string) {
  await getDb()
    .update(events)
    .set({ closedAt: null, closedByMemberId: null, closeApprovedAt: null })
    .where(eq(events.id, eventId));
}

async function asMember(browser: Browser, who: Who) {
  const context = await browser.newContext();
  await signIn(context, who.email);
  const page = await context.newPage();
  await page.goto("/closing-queue");
  // Named by its heading, or only for screen readers under Mine and All.
  await expect(
    page
      .getByRole("region", { name: "Waiting to be closed", exact: true })
      .or(page.getByRole("heading", { name: /Waiting to be closed/ }))
      .first(),
  ).toBeVisible();
  return page;
}

/** The ids of the given events in the order the page lists them (one entry per event). */
async function order(page: Page, ids: string[]) {
  const hrefs = await MAIN(page)
    .getByRole("link")
    .evaluateAll((els) => els.map((el) => el.getAttribute("href") ?? ""));
  const seen: string[] = [];
  for (const href of hrefs) {
    const id = ids.find((i) => href.includes(i));
    if (id && !seen.includes(id)) seen.push(id);
  }
  return seen;
}

/** An event's row on the page: a link on phones, a table row on desktop. */
const rowOf = (page: Page, title: string) =>
  isPhone(page)
    ? MAIN(page).getByRole("link", { name: title })
    : MAIN(page).getByRole("row", { name: new RegExp(title) });

/** An event in the "Closed events to approve" box: a link row at every width. */
const boxRow = (page: Page, title: string) =>
  MAIN(page).getByRole("link", { name: title });

const link = (page: Page, title: string) =>
  MAIN(page).getByRole("link", { name: title }).first();

const day = (d: Date, timeZone: string) =>
  d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone,
  });

test("Confirm the queue lists a member's ended, unclosed events oldest first, with how long each has waited, and leaves out events still to come and cancelled ones", async ({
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

  const page = await asMember(browser, owner);
  const ids = [newest, oldest, middle, upcoming, cancelled].map((e) => e.id);
  await expect
    .poll(() => order(page, ids))
    .toEqual([oldest.id, middle.id, newest.id]);
  await expect(MAIN(page).getByText(upcoming.title)).toHaveCount(0);
  await expect(MAIN(page).getByText(cancelled.title)).toHaveCount(0);

  await expect(rowOf(page, newest.title)).toContainText("2 days");
  await expect(rowOf(page, middle.title)).toContainText("3 days");
  await expect(rowOf(page, oldest.title)).toContainText("5 days");
  await expect(rowOf(page, oldest.title)).toContainText(
    day(oldest.endedAt, oldest.timeZone),
  );

  // The counter sits in the box header beside "Waiting to be closed".
  await expect(
    page
      .getByRole("heading", { name: /Waiting to be closed/ })
      .locator("xpath=.."),
  ).toContainText(/Waiting to be closed\s*3/);
  await shot(page, testInfo, "queue-oldest-first");
});

test("Confirm each row shows when it ended, how long it has waited, how many are on the list and how many sent attendance, and opens the Close event page", async ({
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

  const page = await asMember(browser, owner);
  const ended = day(event.endedAt, event.timeZone);
  if (isPhone(page)) {
    await expect(rowOf(page, event.title)).toContainText(
      `Ended ${ended} · waiting 2 days · 3 on the list · 1 sent attendance`,
    );
    // The last part only shows when someone sent attendance.
    await expect(rowOf(page, quiet.title)).toContainText("3 on the list");
    await expect(rowOf(page, quiet.title)).not.toContainText("sent attendance");
  } else {
    const row = rowOf(page, event.title);
    await expect(row.getByRole("cell", { name: ended })).toBeVisible();
    await expect(row.getByRole("cell", { name: "2 days" })).toBeVisible();
    await expect(
      row.getByRole("cell", { name: "3", exact: true }).first(),
    ).toBeVisible();
    await expect(
      row.getByRole("cell", { name: "1", exact: true }),
    ).toBeVisible();
  }
  await expect(link(page, event.title)).toHaveAttribute(
    "href",
    new RegExp(`/events/${event.id}/close$`),
  );
  await shot(page, testInfo, "queue-row-line");
});

test("Confirm the desktop queue is a table with Event, Ended, Waiting, On the list, Sent attendance and Credit columns, and phones list links", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const owner = await person(`Owner${t}`);
  await makeEvent({
    title: `Queue ${t} table`,
    endedDaysAgo: 2.1,
    organiserId: owner.id,
  });
  const page = await asMember(browser, owner);
  if (isPhone(page)) {
    await expect(MAIN(page).getByRole("table")).toHaveCount(0);
    await expect(
      MAIN(page).getByRole("link", { name: `Queue ${t} table` }),
    ).toBeVisible();
  } else {
    for (const name of [
      "Event",
      "Ended",
      "Waiting",
      "On the list",
      "Sent attendance",
      "Credit",
    ]) {
      await expect(
        MAIN(page).getByRole("columnheader", { name }),
      ).toBeVisible();
    }
  }
  await shot(page, testInfo, "queue-layout");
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
  const page = await asMember(browser, owner);
  await expect(rowOf(page, late.title)).toContainText("Overdue");
  await expect(rowOf(page, late.title)).toContainText("9 days");
  await expect(rowOf(page, fresh.title)).not.toContainText("Overdue");
  await shot(page, testInfo, "queue-overdue");
});

test("Confirm an event is gone from the queue after it is closed and the page reloads", async ({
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
  const page = await asMember(browser, owner);
  await expect(rowOf(page, done.title)).toBeVisible();

  await close(done.id, owner.id, 0, true);
  await page.reload();
  await expect(rowOf(page, keep.title)).toBeVisible();
  await expect(MAIN(page).getByText(done.title)).toHaveCount(0);
  await shot(page, testInfo, "queue-closed-gone");
});

test("Confirm a chair sees the events they chair, and nobody sees an event they can't close", async ({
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

  const chairPage = await asMember(browser, chair);
  await expect(rowOf(chairPage, chaired.title)).toBeVisible();
  await expect(MAIN(chairPage).getByText(theirs.title)).toHaveCount(0);

  const strangerPage = await asMember(browser, stranger);
  await expect(rowOf(strangerPage, theirs.title)).toBeVisible();
  await expect(MAIN(strangerPage).getByText(chaired.title)).toHaveCount(0);
  await shot(strangerPage, testInfo, "queue-only-what-you-can-close");
});

test("Confirm the queue says there are no events waiting when a member has none", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const owner = await person(`Owner${t}`);
  await makeEvent({
    title: `Queue ${t} later`,
    endedDaysAgo: -3,
    organiserId: owner.id,
  });
  const page = await asMember(browser, owner);
  await expect(
    MAIN(page).getByText("No events waiting to be closed."),
  ).toBeVisible();
  await shot(page, testInfo, "queue-empty");
});

test("Confirm someone who can close any event gets Mine and All tabs, Mine holding the events they organise or chair and All holding everyone's, and others get no tabs", async ({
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

  const page = await asMember(browser, holder);
  const mineTab = page.getByRole("tab", { name: /^Mine/ });
  const allTab = page.getByRole("tab", { name: /^All/ });
  await expect(mineTab).toBeVisible();
  await expect(allTab).toBeVisible();

  await mineTab.click();
  await expect(rowOf(page, mine.title)).toBeVisible();
  await expect(rowOf(page, chaired.title)).toBeVisible();
  await expect(MAIN(page).getByText(notMine.title)).toHaveCount(0);

  await allTab.click();
  await expect(rowOf(page, notMine.title)).toBeVisible();
  await expect(rowOf(page, mine.title)).toBeVisible();
  await shot(page, testInfo, "queue-mine-and-all");

  // Someone who can close only their own events sees one list and no tabs.
  const otherPage = await asMember(browser, other);
  await expect(otherPage.getByRole("tab")).toHaveCount(0);
  await expect(rowOf(otherPage, notMine.title)).toBeVisible();
});

test("Confirm closed events waiting for a second approval are in the Closed events to approve box, oldest close first, with who closed them and the decisions made, and never for the member who closed them", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const owner = await person(`Owner${t}`);
  const closer = await person(`Raman${t}`);
  await giveCloseEvents(closer.id);
  const earlier = await makeEvent({
    title: `Queue ${t} closed-earlier`,
    endedDaysAgo: 6.1,
    organiserId: owner.id,
  });
  const later = await makeEvent({
    title: `Queue ${t} closed-later`,
    endedDaysAgo: 6.2,
    organiserId: owner.id,
  });
  const ownClose = await makeEvent({
    title: `Queue ${t} closed-by-owner`,
    endedDaysAgo: 6.3,
    organiserId: owner.id,
  });
  const earlierClosedAt = await close(earlier.id, closer.id, 3);
  await close(later.id, closer.id, 1);
  await close(ownClose.id, owner.id, 2);
  const decided = await Promise.all(
    ["a", "b", "c", "d"].map((n) => person(`Decided${n}${t}`)),
  );
  const decisions = ["approved", "approved", "rejected", "excused"];
  await getDb()
    .insert(eventAttendanceDecisions)
    .values(
      decided.map((m, i) => ({
        eventId: earlier.id,
        memberId: m.id,
        decision: decisions[i]!,
        decidedByMemberId: closer.id,
      })),
    );

  const page = await asMember(browser, owner);
  const box = page.getByRole("heading", { name: /Closed events to approve/ });
  await expect(box).toBeVisible();
  await expect(box.locator("xpath=..")).toContainText(
    /Closed events to approve\s*2/,
  );
  await expect
    .poll(() => order(page, [earlier.id, later.id, ownClose.id]))
    .toEqual([earlier.id, later.id]);
  await expect(MAIN(page).getByText(ownClose.title)).toHaveCount(0);
  await expect(boxRow(page, earlier.title)).toContainText(
    `Closed ${day(earlierClosedAt, earlier.timeZone)} by Pat Raman${t}`,
  );
  await expect(boxRow(page, earlier.title)).toContainText(
    "2 approved, 1 rejected",
  );
  await expect(link(page, earlier.title)).toHaveAttribute(
    "href",
    new RegExp(`/events/${earlier.id}/close$`),
  );
  // A closed event is no longer waiting to be closed: it shows once, in the box.
  await expect(
    MAIN(page).getByRole("link", { name: earlier.title }),
  ).toHaveCount(1);
  await shot(page, testInfo, "queue-closed-to-approve");

  // Whoever closed them never sees them to approve; with nothing else to
  // approve the box isn't there for the closer.
  const closerPage = await asMember(browser, closer);
  await closerPage.getByRole("tab", { name: /^All/ }).click();
  await expect(MAIN(closerPage).getByText(earlier.title)).toHaveCount(0);
  await expect(MAIN(closerPage).getByText(later.title)).toHaveCount(0);

  // Someone else who can close any event sees them.
  const second = await person(`Second${t}`);
  await giveCloseEvents(second.id);
  const secondPage = await asMember(browser, second);
  await expect(
    secondPage.getByRole("heading", { name: /Closed events to approve/ }),
  ).toBeVisible();
  await expect(boxRow(secondPage, earlier.title)).toBeVisible();
  await expect(boxRow(secondPage, later.title)).toBeVisible();
  await expect(boxRow(secondPage, ownClose.title)).toBeVisible();
});

test("Confirm an approved or reopened event is gone from the Closed events to approve box after the page reloads, and the box is gone when none is left", async ({
  browser,
}, testInfo) => {
  const t = tag();
  const owner = await person(`Owner${t}`);
  const closer = await person(`Closer${t}`);
  await giveCloseEvents(closer.id);
  const approved = await makeEvent({
    title: `Queue ${t} approved`,
    endedDaysAgo: 6.1,
    organiserId: owner.id,
  });
  const reopened = await makeEvent({
    title: `Queue ${t} reopened`,
    endedDaysAgo: 6.2,
    organiserId: owner.id,
  });
  const waiting = await makeEvent({
    title: `Queue ${t} waiting`,
    endedDaysAgo: 6.3,
    organiserId: owner.id,
  });
  for (const e of [approved, reopened, waiting]) {
    await close(e.id, closer.id, 2);
  }

  const page = await asMember(browser, owner);
  for (const e of [approved, reopened, waiting]) {
    await expect(boxRow(page, e.title)).toBeVisible();
  }

  await getDb()
    .update(events)
    .set({ closeApprovedAt: new Date() })
    .where(eq(events.id, approved.id));
  await reopen(reopened.id);
  await page.reload();
  await expect(boxRow(page, waiting.title)).toBeVisible();
  await expect(MAIN(page).getByText(approved.title)).toHaveCount(0);
  // A reopened event is waiting to be closed again, so it is in that box, once.
  await expect(
    MAIN(page).getByRole("link", { name: reopened.title }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("heading", { name: /Closed events to approve/ }),
  ).toBeVisible();

  await getDb()
    .update(events)
    .set({ closeApprovedAt: new Date() })
    .where(eq(events.id, waiting.id));
  await page.reload();
  await expect(
    page.getByRole("heading", { name: /Closed events to approve/ }),
  ).toHaveCount(0);
  await shot(page, testInfo, "queue-approved-gone");
});

test("Confirm an event that ended at exactly midnight shows the day it was on, not the next day, in Waiting to be closed", async ({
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

  const page = await asMember(browser, owner);
  const row = rowOf(page, event.title);
  if (isPhone(page)) {
    await expect(row).toContainText(`Ended ${dayOfIt} ·`);
  } else {
    await expect(row.getByRole("cell", { name: dayOfIt })).toBeVisible();
  }
  await expect(row).not.toContainText(day(midnight, timeZone));
  await shot(page, testInfo, "queue-ended-at-midnight");
});

test("Confirm someone who can close every event sees no title or count on the box under Mine and All, which say how many, and the box keeps its name", async ({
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

  const page = await asMember(browser, closer);
  const box = MAIN(page).getByRole("region", {
    name: "Waiting to be closed",
    exact: true,
  });
  for (const tab of ["Mine", "All"]) {
    await click(MAIN(page).getByRole("tab", { name: new RegExp(`^${tab}`) }));
    await expect(box.getByRole("link", { name: event.title })).toBeVisible();
    await expect(box.getByRole("heading")).toHaveCount(0);
    await expect(MAIN(page).getByText("Waiting to be closed")).toHaveCount(0);
  }
  await expect(MAIN(page).getByRole("tab", { name: /^Mine/ })).toHaveText(
    /^Mine\s*1$/,
  );
  await expect(MAIN(page).getByRole("tab", { name: /^All/ })).toHaveText(
    /^All\s*[\d,]+$/,
  );
  await shot(page, testInfo, "queue-box-without-title");
});
