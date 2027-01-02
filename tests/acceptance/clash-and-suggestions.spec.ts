import { eq } from "drizzle-orm";
import type { Browser, Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  credits,
  notBusyGoogleCalendars,
  memberAccountTypes,
  members,
  requirementTargets,
} from "../../server/db/schema.ts";
import { fromWallClock } from "../../server/events.ts";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  connect,
  makeMember as makeGoogleMember,
  setGoogle,
  type FakeCalendar,
} from "./calendar-helpers";
import { THIS_TERM, makeAccountType, tag } from "./roster-helpers";
import {
  MONTH,
  asNewMember,
  chooseShow,
  main,
  makeCalendar,
  makeCalendarEvent,
  open,
  showChip,
} from "./events-calendar-helpers";

// Clash marks and event suggestions, screens (Playwright, phone and desktop).
// The rules (what Fits your free time returns and in what order, the
// requirement it leads with, full events, the Google event a clash is with,
// calendar reading off) are in clash-and-suggestions.test.ts. What the first
// version of the calendar already tests is in events-calendar.spec.ts (the
// List "Clash" label, and Google copies); this file adds the rest of the
// marks, the event page's flash, the order of the suggestions with the line
// that says why, and the invitation to connect.
//
// With calendar reading off the Events page lists no chapter events at all in
// the second server (every switch is off there, the events switch included),
// and the event page answers not found, so that case is the server tests' and
// events-calendar.switches-off.spec.ts's.
//
// SHARED STATE: every test makes its own member, requirements (so calendars)
// and events with a title only it uses, in March 2030, and opens the page with
// its view and date in the address, as events-calendar.spec.ts does. The
// suggestions list holds every upcoming event the member may sign up for, the
// other tests' included, so the tests look only at their own events, found by
// their tag, and a member owes only requirements the test made, so nothing
// another test made can change what they're behind on.
//
// What the tests expect on screen, besides what events-calendar.spec.ts lists
// (assumed where the design gives no exact accessible name):
// - the event page flash is a status region reading "Clashes with <Google event
//   title>, 3:00–5:20 PM" (times in the chapter's time zone, an en dash, AM or
//   PM once at the end) with the line "From your Google Calendar" under it;
// - a clashing entry's accessible name includes "Clashes with your calendar";
//   the Month entry has the clash icon and the Day and Week blocks have no
//   icon, with the Google event's block beside the chapter event's block, not
//   under it;
// - the event popover says "Clashes with <Google event title>." instead of
//   "Clashes with your calendar.";
// - in Fits your free time (List, and desktop's box) the why line reads
//   "<requirement> events first, because you're behind." in
//   the place of the first row, above every event row; Your sign-ups, All
//   events and a member who isn't connected never have it;
// - the rows of List's Fits view and of the box are list items, in the order
//   the suggestions come in (not grouped by day), the box's inside the region
//   named "Fits your free time, <count>";
// - not connected, Fits your free time (List, and the box) says "See events
//   that fit your free time." with a link or
//   button "Connect Google Calendar" that opens Google Calendar settings.
//
// Not covered here: tablet widths (the Playwright projects are phone and
// desktop) and the tablet's popover of the same list.

needsDatabase();

const onPhone = () => test.info().project.name.startsWith("phone");

const WHY = (name: string) => `${name} events first, because you're behind.`;

/** A time on a March 2030 day, in the chapter's time zone, as Google gives it. */
const at = (day: number, hour: number, minute = 0) =>
  fromWallClock(
    `${MONTH}-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    "America/Los_Angeles",
  ).toISOString();

/** A wall-clock time on a March 2030 day, as the event form takes it. */
const wall = (day: number, hour: number) =>
  `${MONTH}-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00`;

type Calendar = Awaited<ReturnType<typeof makeCalendar>>;
type GoogleEvents = FakeCalendar["events"];

/**
 * A signed-in member who owes 100h of each requirement given, with `done`
 * minutes of it done (so behind on any day of the term), and whose Google
 * Calendar is connected with these events.
 */
async function connectedMember(
  browser: Browser,
  owed: { calendar: Calendar; done?: number }[] = [],
  google: GoogleEvents = [],
  hide: FakeCalendar | null = null,
) {
  const g = await makeGoogleMember();
  const db = getDb();
  const [me] = await db
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, g.email));
  const type = await makeAccountType(`Suggest type ${tag()}`);
  await db.insert(memberAccountTypes).values({
    memberId: me!.id,
    termId: THIS_TERM,
    accountTypeId: type.id,
  });
  for (const { calendar, done } of owed) {
    await db.insert(requirementTargets).values({
      requirementId: calendar.requirementId,
      termId: THIS_TERM,
      accountTypeId: type.id,
      amount: 6000,
    });
    if (done) {
      await db.insert(credits).values({
        requirementId: calendar.requirementId,
        termId: THIS_TERM,
        memberId: me!.id,
        amount: done,
      });
    }
  }
  await setGoogle(g.address, [
    { id: g.address, name: "Personal", events: google },
    ...(hide ? [hide] : []),
  ]);
  await connect(g.userId, g.address);
  if (hide) {
    await db
      .insert(notBusyGoogleCalendars)
      .values({ memberId: me!.id, calendarId: hide.id });
  }
  const context = await browser.newContext();
  await signIn(context, g.email);
  return { ...g, id: me!.id, context, page: await context.newPage() };
}

/** Every event row on a list that holds one of this test's events, by label, in the order they're on the page. */
async function order(rows: Locator, t: string, labels: string[]) {
  const found: string[] = [];
  for (const text of await rows.allTextContents()) {
    const label = labels.find((l) => text.includes(`${l} ${t}`));
    if (label) found.push(label);
  }
  return found;
}

/**
 * Three requirements and the events that tell the order apart: the member owes
 * two of them (the first with nothing done, the second with 1h of 100h done,
 * which is behind on any day of the term) and nothing for the third. The first
 * requirement has two events, made last and in the wrong order, so only need
 * and start time can explain what the page shows.
 */
async function suggestions(browser: Browser) {
  const t = tag();
  const most = await makeCalendar();
  const next = await makeCalendar();
  const rest = await makeCalendar();
  const make = (calendar: Calendar, label: string, d: number) =>
    makeCalendarEvent({
      calendar,
      title: `${label} ${t}`,
      starts: wall(d, 14),
      ends: wall(d, 16),
    });
  await make(rest, "Anything", 5);
  await make(next, "Less behind", 6);
  await make(most, "Most behind late", 9);
  await make(most, "Most behind early", 7);
  const me = await connectedMember(browser, [
    { calendar: most },
    { calendar: next, done: 60 },
  ]);
  return {
    ...me,
    t,
    most,
    // The order the page must show: need first, then start time.
    expected: [
      "Most behind early",
      "Most behind late",
      "Less behind",
      "Anything",
    ],
  };
}

test("Confirm an event page flashes a clash with a busy event from a shown Google calendar, naming it, when it is and where it's from", async ({
  browser,
}, testInfo) => {
  const calendar = await makeCalendar();
  const event = await makeCalendarEvent({
    calendar,
    starts: wall(12, 14),
    ends: wall(12, 16),
  });
  const lab = `Lab ${tag()}`;
  const me = await connectedMember(
    browser,
    [],
    [{ title: lab, start: at(12, 15), end: at(12, 17, 20) }],
  );
  try {
    await me.page.goto(`/events/${event.id}`);
    await expect(
      me.page.getByRole("heading", { name: event.title }),
    ).toBeVisible();
    const flash = me.page
      .getByRole("status")
      .filter({ hasText: `Clashes with ${lab}` });
    await expect(flash).toContainText(`Clashes with ${lab}, 3:00–5:20 PM`);
    await expect(flash).toContainText("From your Google Calendar");
    await shot(me.page, testInfo, "event-page-clash");
  } finally {
    await me.context.close();
  }
});

test("Confirm the event page has no clash flash for the event's own copy in Google Calendar, an event in a Google calendar that doesn't count as busy, an event that doesn't overlap, or a member who hasn't connected", async ({
  browser,
}) => {
  const calendar = await makeCalendar();
  const at14 = (d: number) => ({
    calendar,
    starts: wall(d, 14),
    ends: wall(d, 16),
  });
  const copied = await makeCalendarEvent(at14(13));
  const hiddenOne = await makeCalendarEvent(at14(14));
  const apart = await makeCalendarEvent(at14(15));
  const me = await connectedMember(
    browser,
    [],
    [
      {
        title: `${copied.title} (saved)`,
        start: at(13, 14),
        end: at(13, 16),
        // The event's own copy, saved from the public calendar.
        iCalUID: `${copied.id.replace(/-/g, "")}@google.com`,
      },
      // Ends the moment the third event starts.
      { title: `Brunch ${tag()}`, start: at(15, 12), end: at(15, 14) },
    ],
    {
      id: `hidden-${tag()}@group.calendar.google.com`,
      name: "Classes",
      events: [{ title: `Lab ${tag()}`, start: at(14, 15), end: at(14, 17) }],
    },
  );
  const stranger = await asNewMember(browser, "Stranger");
  try {
    for (const [page, ev] of [
      [me.page, copied],
      [me.page, hiddenOne],
      [me.page, apart],
      [stranger.page, copied],
    ] as const) {
      await page.goto(`/events/${ev.id}`);
      // Wait for the page itself, then prove the flash never comes.
      await expect(page.getByRole("heading", { name: ev.title })).toBeVisible();
      await expect(page.getByText(/^Clashes with/), ev.title).toHaveCount(0);
      await expect(page.getByText("From your Google Calendar")).toHaveCount(0);
    }
  } finally {
    await me.context.close();
    await stranger.context.close();
  }
});

test("Confirm a clash shows in Month as a mark on the entry and in the popover names the Google event, and Day and Week set the two side by side with no icon", async ({
  browser,
}, testInfo) => {
  const calendar = await makeCalendar();
  const event = await makeCalendarEvent({
    calendar,
    starts: wall(20, 14),
    ends: wall(20, 16),
  });
  const lab = `Lab ${tag()}`;
  const me = await connectedMember(
    browser,
    [],
    // Starts under 45 minutes after the event, so the two share the width.
    [{ title: lab, start: at(20, 14, 30), end: at(20, 17, 20) }],
  );
  // A phone's calendar first draws the large-screen layout (entries are
  // buttons) and swaps to the phone layout (entries are links) once the page
  // is up, replacing every entry. Looking for the link only means the test
  // acts on the entry that stays, never on one the swap is about to remove.
  const entry = (page: Page) => {
    const name = { name: new RegExp(event.title) };
    return isPhone(page)
      ? main(page).getByRole("link", name).first()
      : main(page)
          .getByRole("button", name)
          .or(main(page).getByRole("link", name))
          .first();
  };
  try {
    const page = me.page;
    if (!isPhone(page)) {
      await open(page, "month");
      await expect(entry(page)).toHaveAccessibleName(
        /Clashes with your calendar/,
      );
      await shot(page, testInfo, "month-clash");
      await click(entry(page));
      const popover = page.getByRole("dialog", {
        name: new RegExp(event.title),
      });
      await expect(popover.getByText(`Clashes with ${lab}.`)).toBeVisible();
      await expect(
        popover.getByText("Clashes with your calendar."),
      ).toHaveCount(0);
      await page.keyboard.press("Escape");
    }
    for (const view of isPhone(page) ? ["day"] : ["week", "day"]) {
      await open(page, view, `${MONTH}-20`);
      const block = entry(page);
      await block.scrollIntoViewIfNeeded();
      await expect(block).toHaveAccessibleName(/Clashes with your calendar/);
      const google = main(page).getByText(lab).first();
      await expect(google).toBeVisible();
      const [a, b] = [
        (await block.boundingBox())!,
        (await google.boundingBox())!,
      ];
      expect(
        a.y < b.y + b.height && b.y < a.y + a.height,
        `${view}: the two are at the same time`,
      ).toBe(true);
      expect(
        a.x + a.width <= b.x + 2 || b.x + b.width <= a.x + 2,
        `${view}: the two sit side by side`,
      ).toBe(true);
      await expect(block.locator("svg"), `${view}: no icon`).toHaveCount(0);
      await shot(page, testInfo, `${view}-clash`);
    }
  } finally {
    await me.context.close();
  }
});

/** The right-hand box, which holds the member's sign-ups and free time. */
const rightColumn = (page: Page) =>
  page.getByRole("complementary").filter({
    has: page.getByRole("heading", { name: /^Fits your free time/ }),
  });

test("Confirm List's Fits your free time puts the events for what the member is most behind on first, with a line above the first row saying why, and the line isn't in All events", async ({
  browser,
}, testInfo) => {
  const s = await suggestions(browser);
  try {
    await open(s.page, "list");
    await expect(main(s.page).getByText(`Anything ${s.t}`)).toBeVisible();
    await expect(
      main(s.page).getByText(/events first, because you're behind/),
    ).toHaveCount(0);

    await chooseShow(s.page, "Fits your free time");
    await expect(s.page).toHaveURL(/show=fits/);
    await expect(showChip(s.page, "Fits your free time")).toBeVisible();
    const why = main(s.page).getByText(WHY(s.most.name));
    await expect(why).toBeVisible();
    await expect(
      main(s.page).getByText(/events first, because you're behind/),
    ).toHaveCount(1);
    const rows = main(s.page).getByRole("listitem");
    expect(await order(rows, s.t, s.expected)).toEqual(s.expected);
    // The line is the first row under the header: nothing is above it.
    const first = (await rows.first().boundingBox())!;
    expect((await why.boundingBox())!.y).toBeLessThanOrEqual(first.y);
    await shot(s.page, testInfo, "list-fits-why");
  } finally {
    await s.context.close();
  }
});

test("Confirm the Fits your free time box on a large screen lists the suggestions in the same order under the why line, and Your sign-ups has none", async ({
  browser,
}, testInfo) => {
  test.skip(onPhone(), "The box is for tablet and desktop");
  const s = await suggestions(browser);
  try {
    await s.page.setViewportSize({ width: 1700, height: 900 });
    await open(s.page, "month");
    const column = rightColumn(s.page);
    const heading = column.getByRole("heading", {
      name: /^Fits your free time/,
    });
    await expect(heading).toBeVisible();
    const why = column.getByText(WHY(s.most.name));
    await expect(why).toBeVisible();
    await expect(
      column.getByText(/events first, because you're behind/),
    ).toHaveCount(1);
    const list = column.getByRole("region", { name: /^Fits your free time/ });
    expect(await order(list.getByRole("listitem"), s.t, s.expected)).toEqual(
      s.expected,
    );
    // Pinned under the header, above the rows.
    const [h, w, l] = [
      (await heading.boundingBox())!,
      (await why.boundingBox())!,
      (await list.boundingBox())!,
    ];
    expect(w.y).toBeGreaterThan(h.y);
    expect(w.y + w.height).toBeLessThanOrEqual(l.y + 1);
    await shot(s.page, testInfo, "box-fits-why");
  } finally {
    await s.context.close();
  }
});

test("Confirm the why line is left out when no suggestion gives credit for what the member is behind on", async ({
  browser,
}) => {
  const t = tag();
  const owed = await makeCalendar();
  const rest = await makeCalendar();
  await makeCalendarEvent({
    calendar: rest,
    title: `Anything ${t}`,
    starts: wall(8, 14),
    ends: wall(8, 16),
  });
  const me = await connectedMember(browser, [{ calendar: owed }]);
  try {
    if (!onPhone()) await me.page.setViewportSize({ width: 1700, height: 900 });
    await open(me.page, "list");
    await chooseShow(me.page, "Fits your free time");
    await expect(main(me.page).getByText(`Anything ${t}`)).toBeVisible();
    await expect(
      main(me.page).getByText(/events first, because you're behind/),
    ).toHaveCount(0);
    if (!onPhone()) {
      const column = rightColumn(me.page);
      await expect(
        column.getByRole("heading", { name: /^Fits your free time/ }),
      ).toBeVisible();
      await expect(
        column.getByText(/events first, because you're behind/),
      ).toHaveCount(0);
    }
  } finally {
    await me.context.close();
  }
});

test("Confirm a member who hasn't connected is invited to connect where the suggestions would be, with no why line", async ({
  browser,
}, testInfo) => {
  const calendar = await makeCalendar();
  await makeCalendarEvent({ calendar });
  const { context, page } = await asNewMember(browser, "Unconnected");
  const invitation = "See events that fit your free time.";
  const connectLink = (scope: Page | Locator) =>
    scope
      .getByRole("link", { name: "Connect Google Calendar" })
      .or(scope.getByRole("button", { name: "Connect Google Calendar" }))
      .first();
  try {
    if (!onPhone()) await page.setViewportSize({ width: 1700, height: 900 });
    await open(page, "list");
    await chooseShow(page, "Fits your free time");
    await expect(main(page).getByText(invitation)).toBeVisible();
    await expect(connectLink(main(page))).toBeVisible();
    await expect(
      page.getByText(/events first, because you're behind/),
    ).toHaveCount(0);
    if (!onPhone()) {
      const column = rightColumn(page);
      await expect(column.getByText(invitation)).toBeVisible();
      await expect(connectLink(column)).toBeVisible();
    }
    await shot(page, testInfo, "invited-to-connect");
    await click(connectLink(main(page)));
    await expect(page).toHaveURL(/\/settings\/google-calendar/);
  } finally {
    await context.close();
  }
});
