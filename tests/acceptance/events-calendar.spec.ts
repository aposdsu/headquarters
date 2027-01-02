import {
  devices,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import {
  checkAccessibility,
  test,
  expect as baseExpect,
} from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  calendars,
  eventAttendanceDecisions,
  events,
  eventSignUps,
  hiddenChapterCalendars,
  members,
  requirements,
  requirementTargets,
  requirementTerms,
  terms,
} from "../../server/db/schema.ts";
import { cancelEvent, signUpForEvent } from "../../server/actions/events.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { fromWallClock } from "../../server/events.ts";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  connect,
  makeMember as makeGoogleMember,
  setGoogle,
} from "./calendar-helpers";
import { switchOn } from "../support/switches";
import { makeAccountType, makeMember, tag, THIS_TERM } from "./roster-helpers";
import {
  boxOf as rectOf,
  cutShort,
  enlarge,
  inside,
  largeTextBrowser,
  overlapping,
  seen as wordsSeen,
  type LargeText,
  type Rect,
} from "./large-text-helpers";
import { sidewaysScroll } from "./layout-helpers";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { saveCalendarView } from "../../server/actions/calendar-view.ts";
import {
  asNewMember,
  chooseShow,
  chooseView,
  clickReady,
  clickUntil,
  closeContext,
  closeFilter,
  currentView,
  expectFilterCount,
  filterButton,
  filterEntry,
  filtersSidebar,
  main,
  makeCalendar,
  makeCalendarEvent,
  open,
  period,
  openFilter,
  ownMonth,
  testMonth,
  useMonth,
  dayLabel,
  expectAtDayStart,
  gridBlock,
  hourLabel,
  hoursRight,
  leftmost,
  scrollerOf,
  showChip,
  untick,
  signedInPage,
  MONTH,
} from "./events-calendar-helpers";
import { watchLoads } from "./load-helpers";
import { clickMenu, holdPage } from "./held-navigation-helpers";
import {
  makeAudience,
  makePoster,
  toAccountTypes,
} from "./announcements-helpers";
import {
  bannerFor,
  bannerOf,
  seed,
  visit,
} from "./announcements-banners-helpers";
import { execMemberId } from "./events-helpers";
import { removeCalendar, seedCalendar } from "./calendar-sharing-helpers";
import { expectShown, leaveUntil } from "./tooltip-helpers";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

// The Events page's calendar views, screens (Playwright, phone and desktop).
// The server rules (what each view and Show returns, the remembered view,
// hidden calendars, the color action and who may use it) are in
// events-calendar.test.ts; with the switch off: events-calendar.switches-off.spec.ts.
//
// SHARED STATE: every test makes its own member, requirement (so calendar) and
// events with a title only it uses, in March 2030, and opens the page with its
// view and date in the address: /events?view=list|day|week|month&date=yyyy-mm-dd
// and, for a Show, &show=signed-up|fits. Google events come from the fake
// Google (calendar-helpers.ts), each test with its own Google address.
//
// What the tests expect on screen (assumed where the design gives no exact
// accessible name):
// - a region named "Calendar" holds the toolbar (or phone header row), the Show
//   chip, the "Showing N of M calendars." line and the view, not desktop's
//   column beside it; the period is its level 2 heading;
// - tablet and desktop: the toolbar is one row holding the buttons "Today",
//   "Previous" and "Next", the period as a level 2 heading, a radio group named
//   "View" with the radios "List", "Day", "Week" and "Month", and a button
//   "Filter" (named "Filter 2" with two filters on);
// - phones: one header row with "Previous", "Next", "Today" and a button
//   "View and filter" (named "View and filter, 2 on" with two on) that opens a
//   dialog of the same name holding menu radio items "List", "Day" and
//   "Month", then the Show items; there is no Week and no "3 days";
// - the Filter panel is a dialog named "Filter" (a popover) or "View and
//   filter" (a sheet). Show is three menu radio items, "All events", "Your
//   sign-ups" and "Fits your free time", the last two with their counters in
//   their names. Each calendar is a checkbox named for it; the calendars'
//   color buttons are named "Color for <calendar>" and open a dialog holding a
//   radio group of the eight colors, each named for its color ("Blue"). Under
//   "Your Google calendars" each Google calendar is a checkbox too;
// - while a Show other than All events is on, a button "Remove filter: <Show>"
//   sits under the toolbar; while a calendar is hidden the text "Showing 1 of
//   3 calendars." and a "Show all" link do;
// - List rows are list items, each a link named by its title (the accessible
//   name is its title); a day's box has its date as a heading; "In Google
//   Calendar" and "Clash" are text in the row; List's "Show earlier days" is a button;
// - the month grid is a grid; every cell's accessible name starts with the
//   day ("Tue, Mar 12") and on phones ends ", open in Day view";
// - desktop's column is a complementary landmark ("Your sign-ups" and "Fits
//   your free time" are headings in it, each box's "Show on calendar" a link,
//   "Show all events" while its own Show is chosen), hidden and shown by the
//   page header's button "Hide sign-ups and free time" / "Show sign-ups and
//   free time";
// - the event popover (tablet and desktop) is a dialog named for the event,
//   with the title as a link, "Open event" and the event's action, "Sign up".

needsDatabase();

// A busy machine renders these pages slowly, so a wait here is longer than
// Playwright's 5 seconds, and so is the test; a wait ends the moment the page
// shows what it waits for, so a quiet machine pays nothing for the longer limit.
const expect = baseExpect.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 60_000 });

/** The Messages bar fixed to the bottom of a computer's screen, while it's on. */
const messagesBar = (page: Page) =>
  page.getByRole("button", { name: /^Messages(, \d+ unread)?$/ });

/** What the calendar may reach down to: the bar's top, or the screen's bottom. */
async function bottomEdge(page: Page) {
  // Events has no bar at the bottom; its Messages button is in the sidebar at
  // the top, and isn't an edge to end above.
  const bar = messagesBar(page);
  const height = page.viewportSize()!.height;
  const y = (await bar.count()) ? (await bar.boundingBox())!.y : height;
  return y > height / 2 ? { bar: true, y } : { bar: false, y: height };
}

/**
 * `target` ends at most 40px above the Messages bar, or less than `clear` above
 * the screen's bottom without it, and never below either.
 */
async function expectReachesBottom(
  page: Page,
  target: Locator,
  clear: number,
  message: string,
) {
  await ready(page);
  await expect(async () => {
    const edge = await bottomEdge(page);
    const box = (await target.boundingBox())!;
    const gap = edge.y - (box.y + box.height);
    expect(gap, message).toBeGreaterThanOrEqual(0);
    if (edge.bar) expect(gap, message).toBeLessThanOrEqual(40);
    else expect(gap, message).toBeLessThan(clear);
  }).toPass();
}

// Tests share one database, and a page lists every event in its month, so a
// month shared by every test (and every repeat) grows slow and its day cells
// overflow into "N more". Each test gets a month of its own.
test.beforeEach(() => useMonth(ownMonth()));
test.afterEach(() => useMonth("2030-03"));

const onPhone = () => test.info().project.name.startsWith("phone");

// Calendar reading brings the member's Google events and everything about free
// time; a run may leave it off.
const reading = () => switchOn("calendar-reading");
const NO_READING = "Calendar reading is switched off in this run";
// What the button that hides desktop's column calls what's in it.
const column = () => (reading() ? "sign-ups and free time" : "your sign-ups");

test("Confirm the page opens on List on a phone and Month on a larger screen the first time", async ({
  browser,
}, testInfo) => {
  const { context, page } = await asNewMember(browser, "First");
  try {
    await page.goto("/events");
    expect(await currentView(page)).toBe(isPhone(page) ? "List" : "Month");
    await shot(page, testInfo, "first-view");
  } finally {
    await closeContext(context);
  }
});

test("Confirm the view switch offers List, Day, Week and Month (List, Day and Month on a phone) and the picked view is remembered, also by /calendar", async ({
  browser,
}, testInfo) => {
  const { context, page } = await asNewMember(browser, "Switch");
  try {
    await page.goto("/events");
    if (isPhone(page)) {
      const panel = await openFilter(page);
      await expect(panel.getByRole("menuitemradio")).toContainText([
        "List",
        "Day",
        "Month",
      ]);
      await expect(
        panel.getByRole("menuitemradio", { name: /Week|3 days/ }),
      ).toHaveCount(0);
      await closeFilter(page);
    } else {
      await expect(
        page.getByRole("radiogroup", { name: "View" }).getByRole("radio"),
      ).toHaveText(["List", "Day", "Week", "Month"]);
    }
    const picked = isPhone(page) ? "Day" : "Week";
    await chooseView(page, picked);
    expect(await currentView(page)).toBe(picked);
    await shot(page, testInfo, "picked-view");
    await page.goto("/events");
    expect(await currentView(page)).toBe(picked);
    await page.goto("/calendar");
    await expect(page).toHaveURL(/\/events(\?|$)/);
    expect(await currentView(page)).toBe(picked);
  } finally {
    await closeContext(context);
  }
});

test("Confirm the toolbar is one aligned row of equal-height controls on a large screen, and one header row on a phone", async ({
  browser,
}, testInfo) => {
  const { context, page } = await asNewMember(browser, "Toolbar");
  try {
    await open(page, "month");
    const names = isPhone(page)
      ? ["Previous", "Next", "Today", "View and filter"]
      : ["Today", "Previous", "Next"];
    // A computer has the filters sidebar where a phone has its button.
    if (!isPhone(page)) await expect(filtersSidebar(page)).toBeVisible();
    for (const name of names)
      await expect(
        page
          .getByRole("button", { name: new RegExp(`^${name}`) })
          .or(page.getByRole("link", { name: new RegExp(`^${name}`) }))
          .first(),
        name,
      ).toBeVisible();
    await expect(period(page).first()).toHaveText(/\S/);
    // Measured until the layout has stopped moving, since fonts and the
    // hydrated page can still shift the row after the controls first appear.
    await expect(async () => {
      const boxes = [];
      for (const name of names) {
        const control = page
          .getByRole("button", { name: new RegExp(`^${name}`) })
          .or(page.getByRole("link", { name: new RegExp(`^${name}`) }))
          .first();
        boxes.push((await control.boundingBox())!);
      }
      const heading = (await period(page).first().boundingBox())!;
      const middles = [...boxes, heading].map((b) => b.y + b.height / 2);
      expect(
        Math.max(...middles) - Math.min(...middles),
        "one line",
      ).toBeLessThan(3);
      if (!isPhone(page)) {
        for (const box of boxes) expect(box.height).toBe(32);
        const view = page.getByRole("radiogroup", { name: "View" });
        expect((await view.boundingBox())!.height).toBe(32);
      }
    }).toPass({ timeout: 15_000 });
    if (!isPhone(page)) {
      await expect(page.getByRole("button", { name: "Calendars" })).toHaveCount(
        0,
      );
      await expect(
        page.getByRole("button", { name: /^Remove filter/ }),
      ).toHaveCount(0);
    }
    await shot(page, testInfo, "toolbar");
  } finally {
    await closeContext(context);
  }
});

test("Confirm the Filter panel holds Show with counters, then Calendars in the app and Your Google calendars, and Filter counts what is on", async ({
  browser,
}, testInfo) => {
  test.skip(!reading(), NO_READING);
  const calendar = await makeCalendar();
  const mine = await makeCalendarEvent({ calendar });
  const g = await makeGoogleMember();
  const { context, page } = await signedInPage(browser, g.email);
  try {
    await setGoogle(g.address, [
      { id: g.address, name: "Personal", events: [] },
      {
        id: "cs-classes@group.calendar.google.com",
        name: "CS classes",
        events: [],
      },
    ]);
    await connect(g.userId, g.address);
    const [me] = await getDb()
      .select({ id: members.id })
      .from(members)
      .where(eq(members.email, g.email));
    await signUpForEvent(getDb(), { memberId: me!.id }, { id: mine.id });
    await open(page, "list");
    const panel = await openFilter(page);
    await expect(panel.getByRole("menuitemradio")).toContainText([
      "All events",
      /Your sign-ups\s*1/,
      "Fits your free time",
    ]);
    await expect(
      panel.getByRole("menuitemradio", { name: "All events" }),
    ).toHaveAttribute("aria-checked", "true");
    await expect(
      panel.getByRole("checkbox", { name: new RegExp(`^${calendar.name}`) }),
    ).toBeChecked();
    await expect(
      panel.getByRole("checkbox", { name: "Personal" }),
    ).toBeChecked();
    await expect(
      panel.getByRole("checkbox", { name: "CS classes" }),
    ).toBeChecked();
    await shot(page, testInfo, "filter-panel");
    await untick(
      panel.getByRole("checkbox", { name: new RegExp(`^${calendar.name}`) }),
    );
    await closeFilter(page);
    // The second change comes straight after the first, without waiting for
    // the first save to show; both must stick.
    const again = await openFilter(page);
    await clickReady(
      again.getByRole("menuitemradio", { name: /^Your sign-ups/ }),
    );
    await closeFilter(page);
    await expectFilterCount(page, 2, { timeout: 30_000 });
    await expect(showChip(page, "Your sign-ups")).toBeVisible();
  } finally {
    await closeContext(context);
  }
});

test("Confirm a second filter change made while the first is still saving shows at once and stays", async ({
  browser,
}) => {
  const calendar = await makeCalendar();
  await makeCalendarEvent({ calendar });
  const { context, page } = await asNewMember(browser, "Quick");
  try {
    await open(page, "list");
    await expect(filterEntry(page)).toBeVisible();
    // Hold every save on its way to the server, so the first change is still
    // saving when the second is made.
    await page.route("**/*", async (route) => {
      const request = route.request();
      if (request.method() === "POST" && request.headers()["next-action"])
        await new Promise((resolve) => setTimeout(resolve, 5_000));
      await route.continue().catch(() => {});
    });
    const panel = await openFilter(page);
    await untick(
      panel.getByRole("checkbox", { name: new RegExp(`^${calendar.name}`) }),
    );
    await closeFilter(page);
    const again = await openFilter(page);
    await clickReady(
      again.getByRole("menuitemradio", { name: /^Your sign-ups/ }),
    );
    await closeFilter(page);
    // Well under the hold: the choice shows without waiting for the saves.
    const shortly = { timeout: 3_000 };
    await expectFilterCount(page, 2, shortly);
    await expect(showChip(page, "Your sign-ups")).toBeVisible(shortly);
    // After the saves finish, and after a reload, both are still on.
    await expectFilterCount(page, 2, { timeout: 30_000 });
    await expect(page).toHaveURL(/show=signed-up/, { timeout: 30_000 });
    await page.unroute("**/*");
    await page.reload();
    await expectFilterCount(page, 2);
    await expect(showChip(page, "Your sign-ups")).toBeVisible();
  } finally {
    await closeContext(context);
  }
});

test("Confirm unticking a calendar drops its events from the view, ticking brings them back, and the choice stays", async ({
  browser,
}) => {
  const [hidden, kept] = [
    await makeCalendar("red"),
    await makeCalendar("green"),
  ];
  const gone = await makeCalendarEvent({ calendar: hidden });
  const stays = await makeCalendarEvent({ calendar: kept });
  const { context, page } = await asNewMember(browser, "Hide");
  try {
    await open(page, "list");
    await expect(main(page).getByText(gone.title)).toBeVisible();
    await expect(main(page).getByText(stays.title)).toBeVisible();
    const panel = await openFilter(page);
    await untick(
      panel.getByRole("checkbox", { name: new RegExp(`^${hidden.name}`) }),
    );
    await closeFilter(page);
    await expect(main(page).getByText(gone.title)).toHaveCount(0);
    await expect(main(page).getByText(stays.title)).toBeVisible();
    await expect(
      main(page).getByText(/^Showing \d+ of \d+ calendars\.$/),
    ).toBeVisible();
    await page.reload();
    await expect(main(page).getByText(stays.title)).toBeVisible();
    await expect(main(page).getByText(gone.title)).toHaveCount(0);
    await clickUntil(main(page).getByRole("link", { name: "Show all" }), () =>
      expect(main(page).getByText(gone.title)).toBeVisible({ timeout: 30_000 }),
    );
  } finally {
    await closeContext(context);
  }
});

test("Confirm Your sign-ups shows only the member's sign-ups and their own Google events, stays as the view changes, and its chip removes it", async ({
  browser,
}, testInfo) => {
  const calendar = await makeCalendar();
  const mine = await makeCalendarEvent({ calendar });
  const other = await makeCalendarEvent({ calendar });
  const g = await makeGoogleMember();
  const { context, page } = await signedInPage(browser, g.email);
  try {
    await setGoogle(g.address, [
      {
        id: g.address,
        name: "Personal",
        events: [
          {
            title: `Dentist ${mine.id.slice(0, 6)}`,
            start: fromWallClock(
              `${testMonth()}-13T10:00`,
              "America/Los_Angeles",
            ).toISOString(),
            end: fromWallClock(
              `${testMonth()}-13T11:00`,
              "America/Los_Angeles",
            ).toISOString(),
          },
        ],
      },
    ]);
    await connect(g.userId, g.address);
    const [me] = await getDb()
      .select({ id: members.id })
      .from(members)
      .where(eq(members.email, g.email));
    await signUpForEvent(getDb(), { memberId: me!.id }, { id: mine.id });
    await open(page, "list");
    await chooseShow(page, "Your sign-ups");
    await expect(page).toHaveURL(/show=signed-up/);
    await expect(main(page).getByText(mine.title)).toBeVisible();
    if (reading())
      await expect(
        main(page).getByText(`Dentist ${mine.id.slice(0, 6)}`),
      ).toBeVisible();
    await expect(main(page).getByText(other.title)).toHaveCount(0);
    await expect(showChip(page, "Your sign-ups")).toBeVisible();
    await shot(page, testInfo, "show-signed-up");
    await chooseView(page, "Day");
    await expect(showChip(page, "Your sign-ups")).toBeVisible();
    await expect(page).toHaveURL(/show=signed-up/);
    await open(page, "list");
    await clickUntil(showChip(page, "Your sign-ups"), () =>
      expect(showChip(page, "Your sign-ups")).toHaveCount(0),
    );
    await expect(main(page).getByText(other.title)).toBeVisible();
  } finally {
    await closeContext(context);
  }
});

test("Confirm List shows the month by day with Show earlier days and Previous in the current month", async ({
  browser,
}, testInfo) => {
  const calendar = await makeCalendar();
  const past = await makeCalendarEvent({
    calendar,
    starts: "2020-03-03T14:00",
    ends: "2020-03-03T16:00",
  });
  const { context, page } = await asNewMember(browser, "Past");
  try {
    await open(page, "list", "2020-03-01");
    await expect(main(page).getByText(past.title)).toBeVisible();
    await expect(
      main(page).getByRole("heading", { name: /Tue, Mar 3/ }),
    ).toBeVisible();
    await shot(page, testInfo, "list-past");
    // On the 1st the month has no earlier days to show. Loaded again if the
    // chapter's day turns while the page loads.
    const chapterDay = () =>
      new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Los_Angeles",
        day: "numeric",
      }).format(new Date());
    let day = "";
    await expect(async () => {
      day = chapterDay();
      await page.goto("/events?view=list");
      // A day's heading, or the month's empty state: the list is drawn.
      await expect(
        main(page).getByRole("heading", { level: 3 }).first(),
      ).toBeVisible();
      expect(chapterDay()).toBe(day);
    }).toPass();
    const earlier = page.getByRole("button", { name: "Show earlier days" });
    if (day === "1") await expect(earlier).toHaveCount(0);
    else await expect(earlier).toBeVisible();
    await expect(period(page).first()).toHaveText(/\S/);
    const before = (await period(page).first().textContent())!;
    const previous = page
      .getByRole("button", { name: /^Previous/ })
      .or(page.getByRole("link", { name: /^Previous/ }))
      .first();
    await clickReady(previous);
    await expect(period(page).first()).not.toHaveText(before);
    await expect(
      page.getByRole("button", { name: "Show earlier days" }),
    ).toHaveCount(0);
  } finally {
    await closeContext(context);
  }
});

test("Confirm a large screen has a column of Your sign-ups and Fits your free time that fills the height, lists every sign-up, and picks the Show", async ({
  browser,
}, testInfo) => {
  test.skip(
    onPhone(),
    "The column is for tablet and desktop; phones carry the same counters in the sheet",
  );
  const calendar = await makeCalendar();
  const made = [];
  for (let day = 20; day < 26; day++)
    made.push(
      await makeCalendarEvent({
        calendar,
        starts: `${testMonth()}-${day}T14:00`,
        ends: `${testMonth()}-${day}T16:00`,
      }),
    );
  const g = await makeGoogleMember();
  const { context, page } = await signedInPage(browser, g.email);
  try {
    await setGoogle(g.address, [
      { id: g.address, name: "Personal", events: [] },
    ]);
    await connect(g.userId, g.address);
    const [me] = await getDb()
      .select({ id: members.id })
      .from(members)
      .where(eq(members.email, g.email));
    for (const e of made)
      await signUpForEvent(getDb(), { memberId: me!.id }, { id: e.id });
    // At the default window the right column gives way to a popover.
    await wide(page);
    await open(page, "month");
    const column = rightColumn(page);
    await expect(
      column.getByRole("heading", { name: /^Your sign-ups/ }),
    ).toContainText("6");
    if (reading())
      await expect(
        column.getByRole("heading", { name: /^Fits your free time/ }),
      ).toBeVisible();
    for (const e of made)
      await expect(column.getByText(e.title)).toHaveCount(1);
    await expectReachesBottom(
      page,
      column,
      48,
      "the column reaches the bottom of the screen",
    );
    await shot(page, testInfo, "summary-column");
    await clickUntil(
      column.getByRole("link", { name: "Show on calendar" }).first(),
      () => expect(showChip(page, "Your sign-ups")).toBeVisible(),
    );
    await expect(
      column.getByRole("link", { name: "Show all events" }),
    ).toBeVisible();
  } finally {
    await closeContext(context);
  }
});

test("Confirm the labelled Hide sign-ups and free time button hides the column, becomes Show, and is remembered", async ({
  browser,
}) => {
  test.skip(onPhone(), "Phones have no column and no button");
  const { context, page } = await asNewMember(browser, "Hide column");
  try {
    await wide(page);
    await open(page, "month");
    await expect(rightColumn(page)).toBeVisible();
    await clickUntil(
      page.getByRole("button", { name: `Hide ${column()}` }),
      () => expect(rightColumn(page)).toHaveCount(0),
    );
    await expect(
      page.getByRole("button", { name: `Show ${column()}` }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("button", { name: `Show ${column()}` }),
    ).toBeVisible();
    await expect(rightColumn(page)).toHaveCount(0);
    await clickUntil(
      page.getByRole("button", { name: `Show ${column()}` }),
      () => expect(rightColumn(page)).toBeVisible(),
    );
  } finally {
    await closeContext(context);
  }
});

/** The page header: the row holding the "Events" title and the page's buttons. */
const pageHeader = (page: Page) =>
  page
    .locator("header")
    .filter({ has: page.getByRole("heading", { name: "Events", level: 1 }) });

/** Waits for the layout to settle, then checks the button sits in the page header, clear of the column's heading. */
async function expectButtonInHeader(
  page: Page,
  name: string,
  newEvent: boolean,
) {
  const header = pageHeader(page);
  const button = header.getByRole("button", { name });
  await expect(button, `${name} is in the page header`).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Calendar" })
      .getByRole("button", { name }),
    `${name} is not in the Calendar region`,
  ).toHaveCount(0);
  const newButton = header
    .getByRole("link", { name: "New event" })
    .or(header.getByRole("button", { name: "New event" }));
  await expect(newButton).toHaveCount(newEvent ? 1 : 0);
  await expect(async () => {
    const box = (await button.boundingBox())!;
    const title = (await header
      .getByRole("heading", { name: "Events", level: 1 })
      .boundingBox())!;
    expect(box.y, "inside the header row").toBeLessThan(title.y + title.height);
    expect(box.y + box.height).toBeGreaterThan(title.y);
    const drafts = header
      .getByRole("button", { name: /^Drafts/ })
      .or(header.getByRole("link", { name: /^Drafts/ }));
    const hasDrafts = (await drafts.count()) > 0;
    if (hasDrafts) {
      const d = (await drafts.first().boundingBox())!;
      expect(d.x - (box.x + box.width), "8px before Drafts").toBeCloseTo(8, 0);
      if (newEvent) {
        const n = (await newButton.boundingBox())!;
        expect(
          n.x - (d.x + d.width),
          "Drafts is 8px before New event",
        ).toBeCloseTo(8, 0);
      }
    } else if (newEvent) {
      const next = (await newButton.boundingBox())!;
      expect(next.x - (box.x + box.width), "8px before New event").toBeCloseTo(
        8,
        0,
      );
    }
    const heading = page.getByRole("heading", { name: /^Your sign-ups/ });
    if (await heading.count()) {
      const h = (await heading.first().boundingBox())!;
      const overlaps =
        box.x < h.x + h.width &&
        h.x < box.x + box.width &&
        box.y < h.y + h.height &&
        h.y < box.y + box.height;
      expect(overlaps, "the button overlaps the Your sign-ups heading").toBe(
        false,
      );
    }
  }).toPass({ timeout: 15_000 });
}

test("Confirm Hide sign-ups and free time is in the page header 8px before New event and clear of the Your sign-ups heading", async ({
  browser,
}, testInfo) => {
  test.skip(onPhone(), "Phones have no column and no button");
  const { context, page } = await signedInPage(browser, SEEDED.exec);
  try {
    await wide(page);
    await open(page, "month");
    await expect(
      page.getByRole("heading", { name: /^Your sign-ups/ }),
    ).toBeVisible();
    await expectButtonInHeader(page, `Hide ${column()}`, true);
    await shot(page, testInfo, "hide-button-in-header");
  } finally {
    await closeContext(context);
  }
});

test("Confirm Show sign-ups and free time is in the page header too when the column is hidden", async ({
  browser,
}, testInfo) => {
  test.skip(onPhone(), "Phones have no column and no button");
  const { context, page } = await asNewMember(browser, "Show in header");
  try {
    await wide(page);
    await open(page, "month");
    await expectButtonInHeader(page, `Hide ${column()}`, false);
    await clickUntil(
      page.getByRole("button", { name: `Hide ${column()}` }),
      () => expect(rightColumn(page)).toHaveCount(0),
    );
    await expectButtonInHeader(page, `Show ${column()}`, false);
    await shot(page, testInfo, "show-button-in-header");
  } finally {
    await closeContext(context);
  }
});

test("Confirm Month fills the height left under the header on a large screen", async ({
  browser,
}, testInfo) => {
  test.skip(onPhone(), "Phones are checked by the Day header test");
  const { context, page } = await asNewMember(browser, "Fills");
  try {
    await open(page, "month");
    const grid = page.getByRole("grid");
    await expect(grid).toBeVisible();
    await expectReachesBottom(
      page,
      grid,
      40,
      "the month reaches the bottom of the screen",
    );
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              document.scrollingElement!.scrollHeight <= window.innerHeight + 1,
          ),
        { message: "the page itself doesn't scroll" },
      )
      .toBe(true);
    await shot(page, testInfo, "month-fills");
  } finally {
    await closeContext(context);
  }
});

test("Confirm on a phone the header stays in place while the hours of Day scroll", async ({
  browser,
}, testInfo) => {
  test.skip(!onPhone(), "Phone only");
  const { context, page } = await asNewMember(browser, "Hours");
  try {
    await open(page, "day", `${testMonth()}-12`);
    const header = [
      page.getByRole("button", { name: /^Next/ }).first(),
      page.getByRole("button", { name: "Today" }),
      filterButton(page),
    ];
    for (const h of header) await expect(h).toBeVisible();
    await expect(
      page.getByText("12 PM", { exact: true }).first(),
    ).toBeVisible();
    const before = await Promise.all(
      header.map(async (h) => (await h.boundingBox())!.y),
    );
    const hour = page.getByText("12 PM", { exact: true }).first();
    const hourBefore = (await hour.boundingBox())!.y;
    await page.mouse.move(200, 500);
    await page.mouse.wheel(0, 300);
    await expect
      .poll(async () => (await hour.boundingBox())!.y, "the hours moved")
      .not.toBe(hourBefore);
    const after = await Promise.all(
      header.map(async (h) => (await h.boundingBox())!.y),
    );
    expect(after).toEqual(before);
    await shot(page, testInfo, "day-scrolled");
  } finally {
    await closeContext(context);
  }
});

test("Confirm tapping a chapter event opens its page on a phone and a popover with Sign up on a larger screen, under the sign-up rules", async ({
  browser,
}, testInfo) => {
  const calendar = await makeCalendar();
  // A month of its own: in a shared one the day's cell can hide this event behind "N more".
  const month = ownMonth();
  // Made side by side: each is its own database write, and none needs another.
  const [open1, closed, { context, page }] = await Promise.all([
    makeCalendarEvent({
      calendar,
      starts: `${month}-27T14:00`,
      ends: `${month}-27T16:00`,
    }),
    makeAccountType(`Other ${tag()}`).then((other) =>
      makeCalendarEvent({
        calendar,
        starts: `${month}-28T14:00`,
        ends: `${month}-28T16:00`,
        whoCanSignUp: { accountTypeIds: [other.id] },
      }),
    ),
    asNewMember(browser, "Popover"),
  ]);
  try {
    if (isPhone(page)) {
      await open(page, "day", `${month}-27`);
      await clickUntil(
        page
          .getByRole("link", { name: new RegExp(open1.title) })
          .or(page.getByRole("button", { name: new RegExp(open1.title) }))
          .first(),
        () => expect(page).toHaveURL(new RegExp(`/events/${open1.id}`)),
      );
      return;
    }
    await open(page, "month", `${month}-01`);
    const popover = page.getByRole("dialog", { name: new RegExp(open1.title) });
    // The event's button does nothing until the page has hydrated.
    await clickUntil(
      page.getByRole("button", { name: new RegExp(open1.title) }).first(),
      () => expect(popover).toBeVisible(),
    );
    await expect(
      popover.getByRole("link", { name: open1.title }),
    ).toBeVisible();
    await expect(
      popover.getByRole("link", { name: "Open event" }),
    ).toBeVisible();
    await shot(page, testInfo, "popover");
    await clickUntil(popover.getByRole("button", { name: "Sign up" }), () =>
      expect(popover.getByText("You're signed up.")).toBeVisible({
        timeout: 30_000,
      }),
    );
    await expect(
      popover.getByRole("button", { name: "Cancel sign-up" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);
    const refused = page.getByRole("dialog", {
      name: new RegExp(closed.title),
    });
    await clickUntil(
      page.getByRole("button", { name: new RegExp(closed.title) }).first(),
      () => expect(refused).toBeVisible(),
    );
    await expect(
      refused.getByRole("link", { name: "Open event" }),
    ).toBeVisible();
    await expect(refused.getByRole("button", { name: "Sign up" })).toHaveCount(
      0,
    );
  } finally {
    await closeContext(context);
  }
});

test("Confirm on a phone the month lists each day's events by title and tapping a day opens it in Day view", async ({
  browser,
}) => {
  const calendar = await makeCalendar();
  // A month of its own, so no other test's events crowd the day.
  const month = ownMonth();
  const e = await makeCalendarEvent({
    calendar,
    starts: `${month}-16T14:00`,
    ends: `${month}-16T16:00`,
  });
  test.skip(!onPhone(), "Phone only");
  const { context, page } = await asNewMember(browser, "Phone month");
  try {
    await open(page, "month", `${month}-01`);
    await expect(
      page.getByRole("grid").getByText(e.title.slice(0, 6)).first(),
    ).toBeVisible();
    await click(
      page.getByRole("button", {
        name: new RegExp(
          `^${dayLabel(month, 16)}, \\d+ events?, open in Day view$`,
        ),
      }),
    );
    await expect(page).toHaveURL(/view=day/);
    await expect(page).toHaveURL(new RegExp(`date=${month}-16`));
    await expect(page.getByText(e.title).first()).toBeVisible();
  } finally {
    await closeContext(context);
  }
});

test("Confirm a Google copy of a chapter event shows once, as the chapter event marked In Google Calendar, and a different overlapping event is a clash", async ({
  browser,
}, testInfo) => {
  test.skip(!reading(), NO_READING);
  const calendar = await makeCalendar();
  const copied = await makeCalendarEvent({
    calendar,
    starts: `${testMonth()}-18T14:00`,
    ends: `${testMonth()}-18T16:00`,
  });
  const clashing = await makeCalendarEvent({
    calendar,
    starts: `${testMonth()}-19T14:00`,
    ends: `${testMonth()}-19T16:00`,
  });
  const g = await makeGoogleMember();
  const { context, page } = await signedInPage(browser, g.email);
  try {
    const at = (day: number, hour: number) =>
      fromWallClock(
        `${testMonth()}-${day}T${hour}:00`,
        "America/Los_Angeles",
      ).toISOString();
    await setGoogle(g.address, [
      {
        id: g.address,
        name: "Personal",
        events: [
          {
            title: `${copied.title} (saved)`,
            start: at(18, 14),
            end: at(18, 16),
            iCalUID: `${copied.id.replace(/-/g, "")}@google.com`,
          },
          { title: "Lab", start: at(19, 15), end: at(19, 17) },
        ],
      },
    ]);
    await connect(g.userId, g.address);
    await open(page, "list");
    await expect(main(page).getByText(copied.title)).toHaveCount(1);
    await expect(main(page).getByText(`${copied.title} (saved)`)).toHaveCount(
      0,
    );
    const row = (t: string) =>
      main(page).getByRole("listitem").filter({ hasText: t });
    await expect(row(copied.title)).toContainText("In Google Calendar");
    await expect(row(copied.title)).not.toContainText("Clash");
    await expect(row(clashing.title)).toContainText("Clash");
    await expect(row(clashing.title)).not.toContainText("In Google Calendar");
    await shot(page, testInfo, "google-copy");
  } finally {
    await closeContext(context);
  }
});

test("Confirm someone who can set requirements changes a calendar's color from the Filter panel, saved at once for everyone and the requirement too, and other members have no color button", async ({
  browser,
}, testInfo) => {
  const calendar = await makeCalendar("blue");
  await makeCalendarEvent({ calendar });
  const { context: execContext, page: execPage } = await signedInPage(
    browser,
    SEEDED.exec,
  );
  let context: BrowserContext | undefined;
  try {
    const member = await asNewMember(browser, "Colors");
    context = member.context;
    const page = member.page;
    await open(page, "list");
    const plain = await openFilter(page);
    await expect(
      plain.getByRole("checkbox", { name: new RegExp(`^${calendar.name}`) }),
    ).toBeVisible();
    await expect(
      plain.getByRole("button", { name: /^Color for / }),
    ).toHaveCount(0);
    await closeFilter(page);

    await open(execPage, "list");
    const panel = await openFilter(execPage);
    await click(
      panel.getByRole("button", { name: `Color for ${calendar.name}` }),
    );
    const menu = execPage.getByRole("dialog", {
      name: new RegExp(`Color for ${calendar.name}`),
    });
    await expect(menu.getByRole("radio")).toHaveCount(8);
    await expect(menu.getByRole("radio", { name: "Blue" })).toBeChecked();
    await click(menu.getByRole("radio", { name: "Red" }));
    await expect(execPage.getByText("Saved.")).toBeVisible();
    await shot(execPage, testInfo, "color-menu");
    await expect
      .poll(
        async () =>
          (
            await getDb()
              .select()
              .from(calendars)
              .where(eq(calendars.id, calendar.id))
          )[0]!.color,
      )
      .toBe("red");
    const [requirement] = await getDb()
      .select()
      .from(requirements)
      .where(eq(requirements.id, calendar.requirementId));
    expect(requirement!.color).toBe("red");
  } finally {
    await closeContext(context);
    await closeContext(execContext);
  }
});

/** Whether the text is drawn struck through, by itself or by what holds it. */
const struckThrough = (text: Locator) =>
  text.evaluate((el) => {
    for (let at: Element | null = el; at; at = at.parentElement)
      if (getComputedStyle(at).textDecorationLine.includes("line-through"))
        return true;
    return false;
  });

test("Confirm every view marks a cancelled event and offers no sign-up for it", async ({
  browser,
}, testInfo) => {
  // A month no other test, or other run of this one, puts events in, so each
  // day has room to show these.
  const month = ownMonth();
  const calendar = await makeCalendar();
  const make = (title: string, day: number) =>
    makeCalendarEvent({
      calendar,
      title: `${title} ${tag()}`,
      starts: `${month}-${day}T14:00`,
      ends: `${month}-${day}T16:00`,
      attendanceLimit: 20,
    });
  const mine = await make("Picnic", 10);
  const other = await make("Mixer", 11);
  const on = await make("Hike", 12);
  const { member, context, page } = await asNewMember(browser, "Cancelled");
  try {
    const joined = await signUpForEvent(
      getDb(),
      { memberId: member.id },
      { id: mine.id },
    );
    expect(joined.ok, JSON.stringify(joined)).toBe(true);
    for (const e of [mine, other]) {
      const done = await cancelEvent(
        getDb(),
        { memberId: await execMemberId() },
        { id: e.id, applyTo: "this", message: "Rain." },
      );
      expect(done.ok, JSON.stringify(done)).toBe(true);
    }
    const row = (title: string) =>
      main(page).getByRole("listitem").filter({ hasText: title });

    await open(page, "list", `${month}-01`);
    for (const e of [mine, other]) {
      await expect(
        row(e.title).getByText("Cancelled", { exact: true }),
      ).toBeVisible();
      await expect(row(e.title)).not.toContainText("spots");
    }
    const labels = await row(mine.title).innerText();
    if (labels.includes("Signed up"))
      expect(labels.indexOf("Cancelled")).toBeLessThan(
        labels.indexOf("Signed up"),
      );
    await expect(row(on.title)).toBeVisible();
    await expect(row(on.title)).not.toContainText("Cancelled");
    await shot(page, testInfo, "cancelled-list");

    const named = (title: string) => new RegExp(`^Cancelled: .*${title}`);
    const views = isPhone(page) ? ["day"] : ["month", "week", "day"];
    for (const view of views) {
      await open(page, view, `${month}-10`);
      const entry = page.getByRole(isPhone(page) ? "link" : "button", {
        name: named(mine.title),
      });
      await expect(entry, view).toBeVisible();
      await expect
        .poll(
          () => struckThrough(entry.getByText(mine.title, { exact: true })),
          { message: `struck through in ${view}` },
        )
        .toBe(true);
      await shot(page, testInfo, `cancelled-${view}`);
    }

    if (isPhone(page)) {
      // A phone's month cell is named for its day, so only the line through
      // the title marks it; tapping goes to the event page, with no popover.
      await open(page, "month", `${month}-01`);
      const grid = page.getByRole("grid");
      const title = (t: string) => grid.getByText(t, { exact: true });
      await expect(title(mine.title)).toBeVisible();
      await expect
        .poll(() => struckThrough(title(mine.title)), {
          message: "struck through in month",
        })
        .toBe(true);
      expect(await struckThrough(title(on.title))).toBe(false);
      await shot(page, testInfo, "cancelled-month");
      return;
    }

    await open(page, "month", `${month}-01`);
    const line = page.getByRole("button", { name: new RegExp(on.title) });
    await expect(line).not.toHaveAccessibleName(/Cancelled/);
    expect(await struckThrough(line.getByText(on.title))).toBe(false);
    for (const e of [mine, other]) {
      await click(page.getByRole("button", { name: named(e.title) }));
      const popover = page.getByRole("dialog", { name: new RegExp(e.title) });
      await expect(
        popover.getByText("Cancelled.", { exact: true }),
      ).toBeVisible();
      await expect(
        popover.getByRole("link", { name: "Open event" }),
      ).toBeVisible();
      await expect(
        popover.getByRole("button", { name: /Sign up|Cancel sign-up/ }),
      ).toHaveCount(0);
      await expect(popover).not.toContainText("spots");
      await shot(page, testInfo, "cancelled-popover");
      await page.keyboard.press("Escape");
      await expect(popover).toHaveCount(0);
    }
  } finally {
    await closeContext(context);
  }
});

test("Confirm List says Signed up on a past sign-up until the event is closed, then Attended, Excused or Didn't attend", async ({
  browser,
}, testInfo) => {
  const calendar = await makeCalendar();
  const make = (title: string) =>
    makeCalendarEvent({
      calendar,
      title: `${title} ${tag()}`,
      starts: "2020-03-05T14:00",
      ends: "2020-03-05T16:00",
    });
  const attended = await make("Picnic");
  const excused = await make("Mixer");
  const missed = await make("Hike");
  const waiting = await make("Social");
  const unclosed = await make("Rush");
  const left = await make("Gala");
  const { member, context, page } = await asNewMember(browser, "Marks");
  try {
    const db = getDb();
    const closedAt = new Date("2020-03-06T00:00:00Z");
    for (const e of [attended, excused, missed, waiting, unclosed, left])
      await db.insert(eventSignUps).values({
        eventId: e.id,
        memberId: member.id,
        cancelledAt: e === left ? closedAt : null,
      });
    for (const [e, decision] of [
      [attended, "approved"],
      [excused, "excused"],
      [waiting, "approved"],
    ] as const)
      await db
        .insert(eventAttendanceDecisions)
        .values({ eventId: e.id, memberId: member.id, decision });
    for (const e of [attended, excused, missed, waiting, left])
      await db
        .update(events)
        .set({ closedAt, closeApprovedAt: e === waiting ? null : closedAt })
        .where(eq(events.id, e.id));

    const marks = ["Signed up", "Attended", "Excused", "Didn't attend"];
    const expected = [
      [attended, "Attended"],
      [excused, "Excused"],
      [missed, "Didn't attend"],
      [waiting, "Signed up"],
      [unclosed, "Signed up"],
    ] as const;
    const row = (title: string) =>
      main(page).getByRole("listitem").filter({ hasText: title });
    const check = async () => {
      for (const [e, mark] of expected) {
        for (const other of marks)
          await expect(
            row(e.title).getByText(other, { exact: true }),
            `${e.title}: ${other}`,
          ).toHaveCount(other === mark ? 1 : 0);
      }
    };

    await open(page, "list", "2020-03-01");
    await check();
    await expect(row(left.title)).toBeVisible();
    for (const mark of marks)
      await expect(
        row(left.title).getByText(mark, { exact: true }),
      ).toHaveCount(0);
    await shot(page, testInfo, "past-marks");

    await page.goto("/events?view=list&date=2020-03-01&show=signed-up");
    await check();
    await expect(row(left.title)).toHaveCount(0);
  } finally {
    await closeContext(context);
  }
});

// Previous and Next, clicked quickly while the page's loads are held back.

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return isoDate(d);
};
const addMonths = (month: string, months: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y!, m! - 1 + months, 1, 12));
  return isoDate(d).slice(0, 7);
};
/** The first Sunday on or after the 8th of the month: a week's date in the address. */
const aSunday = (month: string) => {
  let date = `${month}-08`;
  while (new Date(`${date}T12:00:00Z`).getUTCDay() !== 0)
    date = addDays(date, 1);
  return date;
};

const previousButton = (page: Page) =>
  page
    .getByRole("button", { name: /^Previous/ })
    .or(page.getByRole("link", { name: /^Previous/ }))
    .first();
const nextButton = (page: Page) =>
  page
    .getByRole("button", { name: /^Next/ })
    .or(page.getByRole("link", { name: /^Next/ }))
    .first();

/** Holds every page load (the fetches a navigation makes) for a few seconds. */
async function holdLoads(page: Page) {
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (
      request.method() === "GET" &&
      (request.headers()["rsc"] || request.url().includes("_rsc="))
    )
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    await route.continue().catch(() => {});
  });
}

/** The heading a view shows for a date, read from a plain load. */
async function headingFor(page: Page, view: string, date: string) {
  await open(page, view, date);
  await expect(period(page).first()).toHaveText(/\S/);
  return (await period(page).first().textContent())!;
}

async function expectSettledOn(
  page: Page,
  view: string,
  date: string,
  heading: string,
) {
  const slow = { timeout: 30_000 };
  await expect(page).toHaveURL(new RegExp(`date=${date}`), slow);
  await expect(period(page).first()).toHaveText(heading, slow);
  // It stays: nothing brings the old period back afterwards.
  await page.waitForTimeout(2_000);
  await expect(page).toHaveURL(new RegExp(`date=${date}`));
  await expect(period(page).first()).toHaveText(heading);
  await page.unroute("**/*");
  await page.reload();
  await expect(page).toHaveURL(new RegExp(`date=${date}`));
  await expect(period(page).first()).toHaveText(heading);
  await expect(page).toHaveURL(new RegExp(`view=${view}`));
}

test("Confirm clicking Next twice quickly in Month view moves two months and stays there", async ({
  browser,
}, testInfo) => {
  const month = testMonth();
  const target = `${addMonths(month, 2)}-01`;
  const { context, page } = await asNewMember(browser, "Twice");
  try {
    const heading = await headingFor(page, "month", target);
    await open(page, "month", `${month}-01`);
    await expect(period(page).first()).not.toHaveText(heading);
    await holdLoads(page);
    await clickReady(nextButton(page));
    await clickReady(nextButton(page));
    await expectSettledOn(page, "month", target, heading);
    await shot(page, testInfo, "two-months-ahead");
  } finally {
    await closeContext(context);
  }
});

test("Confirm clicking Previous twice quickly in Month view moves two months back and stays there", async ({
  browser,
}) => {
  const month = testMonth();
  const target = `${addMonths(month, -2)}-01`;
  const { context, page } = await asNewMember(browser, "TwiceBack");
  try {
    const heading = await headingFor(page, "month", target);
    await open(page, "month", `${month}-01`);
    await holdLoads(page);
    await clickReady(previousButton(page));
    await clickReady(previousButton(page));
    await expectSettledOn(page, "month", target, heading);
  } finally {
    await closeContext(context);
  }
});

test("Confirm clicking Next twice quickly in Week view moves two weeks and stays there", async ({
  browser,
}) => {
  test.skip(onPhone(), "phones have no Week view");
  const start = aSunday(testMonth());
  const target = addDays(start, 14);
  const { context, page } = await asNewMember(browser, "WeekTwice");
  try {
    const heading = await headingFor(page, "week", target);
    await open(page, "week", start);
    await holdLoads(page);
    await clickReady(nextButton(page));
    await clickReady(nextButton(page));
    await expectSettledOn(page, "week", target, heading);
  } finally {
    await closeContext(context);
  }
});

test("Confirm clicking Previous twice quickly in Week view moves two weeks back and stays there", async ({
  browser,
}) => {
  test.skip(onPhone(), "phones have no Week view");
  const start = aSunday(testMonth());
  const target = addDays(start, -14);
  const { context, page } = await asNewMember(browser, "WeekBack");
  try {
    const heading = await headingFor(page, "week", target);
    await open(page, "week", start);
    await holdLoads(page);
    await clickReady(previousButton(page));
    await clickReady(previousButton(page));
    await expectSettledOn(page, "week", target, heading);
  } finally {
    await closeContext(context);
  }
});

test("Confirm clicking Next twice quickly in Day view moves two days and stays there", async ({
  browser,
}) => {
  const start = `${testMonth()}-10`;
  const target = addDays(start, 2);
  const { context, page } = await asNewMember(browser, "DayTwice");
  try {
    const heading = await headingFor(page, "day", target);
    await open(page, "day", start);
    await holdLoads(page);
    await clickReady(nextButton(page));
    await clickReady(nextButton(page));
    await expectSettledOn(page, "day", target, heading);
  } finally {
    await closeContext(context);
  }
});

test("Confirm clicking Previous twice quickly in Day view moves two days back and stays there", async ({
  browser,
}) => {
  const start = `${testMonth()}-10`;
  const target = addDays(start, -2);
  const { context, page } = await asNewMember(browser, "DayBack");
  try {
    const heading = await headingFor(page, "day", target);
    await open(page, "day", start);
    await holdLoads(page);
    await clickReady(previousButton(page));
    await clickReady(previousButton(page));
    await expectSettledOn(page, "day", target, heading);
  } finally {
    await closeContext(context);
  }
});

test("Confirm showing a hidden calendar straight after Next keeps the new month and shows the calendar's events", async ({
  browser,
}, testInfo) => {
  const month = testMonth();
  const next = addMonths(month, 1);
  const calendar = await makeCalendar();
  const later = await makeCalendarEvent({
    calendar,
    starts: `${next}-12T14:00`,
    ends: `${next}-12T16:00`,
  });
  const { context, page } = await asNewMember(browser, "ShowAfterNext");
  try {
    const heading = await headingFor(page, "month", `${next}-01`);
    await open(page, "month", `${month}-01`);
    const panel = await openFilter(page);
    await untick(
      panel.getByRole("checkbox", { name: new RegExp(`^${calendar.name}`) }),
    );
    await closeFilter(page);
    // The calendar stays hidden after a reload, so the save has finished.
    await page.reload();
    await expect(
      main(page).getByText(/^Showing \d+ of \d+ calendars\.$/),
    ).toBeVisible();
    await holdLoads(page);
    await clickReady(nextButton(page));
    // Ticks the hidden calendar in the Filter panel: one click, straight after Next.
    const again = await openFilter(page);
    const box = again.getByRole("checkbox", {
      name: new RegExp(`^${calendar.name}`),
    });
    await expect(box).not.toBeChecked();
    await clickReady(box);
    await expect(box).toBeChecked();
    await closeFilter(page);
    await expectSettledOn(page, "month", `${next}-01`, heading);
    await expect(
      main(page).getByText(/^Showing \d+ of \d+ calendars\.$/),
    ).toHaveCount(0);
    await expect(main(page).getByText(later.title)).toBeVisible();
    await shot(page, testInfo, "next-then-show-all");
  } finally {
    await closeContext(context);
  }
});

test("Confirm on a phone-width screen a place written as one long word wraps inside its row in the list", async ({
  browser,
}, testInfo) => {
  const word = `Warehouse${tag()}${"northparking".repeat(10)}`;
  const event = await makeCalendarEvent({ locations: [{ text: word }] });
  const { context, page } = await asNewMember(browser, "LongPlace");
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "list");
    const row = main(page)
      .getByRole("listitem")
      .filter({ hasText: event.title });
    await expect(row).toBeVisible();
    const found = await row.evaluate((el, wanted) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = (node.nodeValue ?? "").indexOf(wanted);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + wanted.length);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        if (!rects.length) continue;
        // Any box around the word that holds more than it shows.
        let cut = false;
        for (let box = node.parentElement; box; box = box.parentElement) {
          if (box.clientWidth && box.scrollWidth > box.clientWidth + 1) {
            cut = true;
          }
          if (box === el) break;
        }
        return {
          lines: new Set(rects.map((r) => Math.round(r.top))).size,
          right: Math.max(...rects.map((r) => r.right)),
          edge: el.getBoundingClientRect().right,
          cut,
        };
      }
      return null;
    }, word);
    expect(found).not.toBeNull();
    expect(found!.lines).toBeGreaterThan(1);
    expect(found!.right).toBeLessThanOrEqual(found!.edge + 1);
    expect(found!.cut).toBe(false);
    await shot(page, testInfo, "long-word-place");
  } finally {
    await closeContext(context);
  }
});

/**
 * A member with a Show chosen and a calendar hidden, so the toolbar's button
 * reads "Filter 2", which leaves the period's title the least room.
 */
async function withTwoFilters(browser: Browser, lastName: string) {
  const calendar = await makeCalendar();
  const made = await asNewMember(browser, lastName);
  await getDb()
    .insert(hiddenChapterCalendars)
    .values({ memberId: made.member.id, calendarId: calendar.id });
  return made;
}
const filtered = (view: string, date: string) =>
  `/events?view=${view}&date=${date}&show=signed-up`;

/** How far the title runs past its box; nothing when it's shown in full. */
const cutOff = (page: Page) =>
  period(page).evaluate((el) => el.scrollWidth - el.clientWidth);

/** Where the toolbar's controls sit, and the calendar's right edge. */
async function toolbar(page: Page) {
  const calendar = main(page);
  const box = async (at: Locator) => (await at.boundingBox())!;
  return {
    edge: (await box(calendar)).x + (await box(calendar)).width,
    today: await box(calendar.getByRole("button", { name: "Today" })),
    previous: await box(calendar.getByRole("button", { name: "Previous" })),
    next: await box(calendar.getByRole("button", { name: "Next" })),
    title: await box(period(page)),
    views: await box(calendar.getByRole("radiogroup", { name: "View" })),
    filter: await box(page.getByRole("button", { name: "Filter 2" })),
  };
}

test("Confirm at tablet width the toolbar fits one row with the month or the week's dates in full, the week's year left to screen readers", async ({
  browser,
}, testInfo) => {
  const { context, page } = await withTwoFilters(browser, "LongMonth");
  const titles = [
    { view: "month", date: "2026-09-01", title: "September 2026" },
    { view: "list", date: "2026-09-01", title: "September 2026" },
    { view: "week", date: "2026-09-13", title: "Sep 13 – 19, 2026" },
    { view: "week", date: "2026-09-27", title: "Sep 27 – Oct 3, 2026" },
  ];
  // The width the year takes on screen.
  const yearWidth = () =>
    period(page).evaluate((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeValue?.includes("2026")) {
          return node.parentElement!.getBoundingClientRect().width;
        }
      }
      return null;
    });
  try {
    for (const { view, date, title } of titles) {
      await page.setViewportSize({ width: 768, height: 1024 });
      await page.goto(filtered(view, date));
      await expect(
        page.getByRole("button", { name: "Filter 2" }),
      ).toBeVisible();
      // A screen reader hears the year even where it isn't drawn.
      await expect(period(page)).toHaveText(title);
      await page.evaluate(() => document.fonts.ready);
      await expect.poll(() => cutOff(page)).toBeLessThanOrEqual(0);
      if (view === "week") {
        await expect.poll(yearWidth).toBeLessThanOrEqual(1);
      } else {
        expect(await yearWidth()).toBeGreaterThan(1);
      }
      const row = await toolbar(page);
      const middle = row.today.y + row.today.height / 2;
      for (const item of [
        row.previous,
        row.next,
        row.title,
        row.views,
        row.filter,
      ]) {
        expect(Math.abs(item.y + item.height / 2 - middle)).toBeLessThan(4);
      }
      expect(row.filter.x + row.filter.width).toBeLessThanOrEqual(row.edge + 1);
      expect(row.views.height).toBeCloseTo(40, 0);
      await shot(page, testInfo, `title-${view}-${date}`);

      await page.setViewportSize({ width: 1280, height: 800 });
      await expect(period(page)).toHaveText(title);
      await expect.poll(yearWidth).toBeGreaterThan(1);
      // A computer has the filters sidebar, not the Filter button the row holds.
      await expect(filtersSidebar(page)).toBeVisible();
      await expect
        .poll(
          async () =>
            (await main(page)
              .getByRole("radiogroup", { name: "View" })
              .boundingBox())!.height,
        )
        .toBeCloseTo(32, 0);
    }
  } finally {
    await closeContext(context);
  }
});

test("Confirm on a small desktop where the filters and sign-ups columns give way, the toolbar keeps the month in full and nothing overlaps", async ({
  browser,
}, testInfo) => {
  const { context, page } = await withTwoFilters(browser, "SmallDesk");
  try {
    await page.setViewportSize({ width: 1024, height: 768 });
    for (const view of ["month", "list"]) {
      await page.goto(filtered(view, "2026-09-01"));
      await expect(
        page.getByRole("button", { name: "Collapse sidebar" }),
      ).toBeVisible();
      // Neither column fits beside the calendar at 1024px: the Filter button is
      // back and the sign-ups button reads Show.
      await expect(
        page.getByRole("button", { name: `Show ${column()}` }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Filter 2" }),
      ).toBeVisible();
      await expect(period(page)).toHaveText("September 2026");
      await page.evaluate(() => document.fonts.ready);
      await expect.poll(() => cutOff(page)).toBeLessThanOrEqual(0);

      const { edge, ...items } = await toolbar(page);
      const boxes = Object.entries(items);
      for (const [name, a] of boxes) {
        expect(a.x + a.width, `${name} stays inside`).toBeLessThanOrEqual(
          edge + 1,
        );
        for (const [other, b] of boxes) {
          if (name >= other) continue;
          const overlap =
            a.x < b.x + b.width - 1 &&
            b.x < a.x + a.width - 1 &&
            a.y < b.y + b.height - 1 &&
            b.y < a.y + a.height - 1;
          expect(overlap, `${name} overlaps ${other}`).toBe(false);
        }
      }
      // Too wide for one row, the view switch and Filter drop together.
      const { today, views, filter } = items;
      expect(views.height).toBeCloseTo(32, 0);
      if (views.y >= today.y + today.height) {
        expect(views.y - (today.y + today.height)).toBeCloseTo(8, 0);
        expect(Math.abs(views.x - today.x)).toBeLessThan(2);
        expect(
          Math.abs(filter.y + filter.height / 2 - (views.y + views.height / 2)),
        ).toBeLessThan(4);
      } else {
        expect(filter.y).toBeLessThan(today.y + today.height);
      }
      await shot(page, testInfo, `small-desktop-${view}`);

      // Text at twice the size: the controls may wrap further, the view
      // buttons inside their box too, but none is pushed out of reach.
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
      const buttons = main(page)
        .getByRole("radiogroup", { name: "View" })
        .getByRole("radio");
      await expect(buttons).toHaveCount(4);
      const large = await toolbar(page);
      const controls = Object.entries(large).flatMap(([name, box]) =>
        typeof box === "number" ? [] : [{ name, box }],
      );
      for (const button of await buttons.all()) {
        controls.push({
          name: (await button.textContent()) ?? "a view button",
          box: (await button.boundingBox())!,
        });
      }
      for (const { name, box } of controls) {
        expect(box.x + box.width, `${name} stays inside`).toBeLessThanOrEqual(
          large.edge + 1,
        );
      }
      await shot(page, testInfo, `small-desktop-large-text-${view}`);
    }
  } finally {
    await closeContext(context);
  }
});

test("Confirm a week block too narrow for words shows none and is still named by its title", async ({
  browser,
}, testInfo) => {
  test.skip(onPhone(), "phones have no Week view");
  const calendar = await makeCalendar();
  // Eight at once, so the day widens and each gets no more than it needs.
  const atOnce = [];
  for (let i = 0; i < 8; i++) {
    atOnce.push(await makeCalendarEvent({ calendar }));
  }
  const { context, page } = await asNewMember(browser, "Sliver");
  try {
    await open(page, "week", `${testMonth()}-12`);
    const block = main(page).getByRole("button", {
      name: new RegExp(atOnce[0]!.title),
    });
    await expect(block).toBeVisible();
    expect((await block.boundingBox())!.width).toBeLessThan(28);
    // How wide each piece of text in the block can show: the narrowest box
    // between it and the block. A screen reader still reads it.
    const widths = await block.evaluate((el) => {
      const found: number[] = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.nodeValue?.trim()) continue;
        let narrowest = Infinity;
        for (
          let box = node.parentElement;
          box && box !== el;
          box = box.parentElement
        ) {
          const { display } = getComputedStyle(box);
          if (display !== "inline") {
            narrowest = Math.min(narrowest, box.getBoundingClientRect().width);
          }
        }
        found.push(narrowest);
      }
      return found;
    });
    expect(widths.length).toBeGreaterThan(0);
    for (const width of widths) expect(width).toBeLessThanOrEqual(1);
    await shot(page, testInfo, "narrow-week-blocks");
  } finally {
    await closeContext(context);
  }
});

test("Confirm a Day block's time and place that don't fit end in an ellipsis", async ({
  browser,
}, testInfo) => {
  const place =
    `Warehouse ${tag()} ${"behind the north parking structure ".repeat(12)}`.trim();
  const event = await makeCalendarEvent({ locations: [{ text: place }] });
  const { context, page } = await asNewMember(browser, "Ellipsis");
  try {
    await open(page, "day", `${testMonth()}-12`);
    // A block is a link on a phone and a button on larger screens.
    const block = main(page).getByRole(onPhone() ? "link" : "button", {
      name: new RegExp(event.title),
    });
    await expect(block).toBeVisible();
    // The box that clips the line: the nearest one around it that isn't inline.
    const line = await block.evaluate((el, wanted) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.nodeValue?.includes(wanted)) continue;
        let box = node.parentElement!;
        while (getComputedStyle(box).display === "inline") {
          box = box.parentElement!;
        }
        const style = getComputedStyle(box);
        return {
          ellipsis: style.textOverflow,
          flex: style.display.includes("flex"),
          over: box.scrollWidth - box.clientWidth,
        };
      }
      return null;
    }, place);
    expect(line).not.toBeNull();
    expect(line!.ellipsis).toBe("ellipsis");
    expect(line!.flex).toBe(false);
    expect(line!.over).toBeGreaterThan(0);
    await shot(page, testInfo, "day-block-ellipsis");
  } finally {
    await closeContext(context);
  }
});

/** A new member signed in to a browser with large text, with one event of theirs to see. */
async function withLargeText(
  how: LargeText,
  lastName: string,
  options: BrowserContextOptions,
) {
  const event = await makeCalendarEvent();
  const member = await makeMember({
    lastName: `${lastName}${tag()}`,
    signIn: true,
  });
  const { context, close } = await largeTextBrowser(how, options);
  try {
    await signIn(context, member.email!);
    return { event, page: await context.newPage(), close };
  } catch (error) {
    await close();
    throw error;
  }
}

test("Confirm with the browser's text size at 200% a phone's List and Day show the period and every header control, with no sideways scroll", async ({}, testInfo) => {
  test.skip(!onPhone(), "Phone rules");
  test.setTimeout(120_000);
  const { page, close } = await withLargeText("browser", "BigPhone", {
    ...devices["Pixel 7"],
    viewport: { width: 390, height: 844 },
  });
  try {
    for (const view of ["list", "day"]) {
      await open(page, view, `${testMonth()}-12`);
      await expect(period(page)).toBeAttached();
      await enlarge(page, "browser");
      await shot(page, testInfo, `large-text-phone-${view}`);
      expect
        .soft(await cutShort(period(page)), `${view}: the period is cut off`)
        .toEqual([]);
      const title = await wordsSeen(period(page), "text");
      expect(title, `${view}: the period can be seen`).not.toBeNull();
      const items: [string, Rect][] = [["the period", title!]];
      const header = main(page);
      for (const [name, at] of [
        ["Previous", header.getByRole("button", { name: "Previous" })],
        ["Next", header.getByRole("button", { name: "Next" })],
        ["Today", header.getByRole("button", { name: "Today" })],
        ["View and filter", filterButton(page)],
      ] as const) {
        await expect.soft(at, `${view}: ${name} shows`).toBeVisible();
        const rect = await wordsSeen(at);
        expect(rect, `${view}: ${name} can be seen`).not.toBeNull();
        items.push([name, rect!]);
      }
      const screen = { left: 0, top: 0, right: 390, bottom: 844 };
      for (const [name, rect] of items) {
        expect
          .soft(inside(rect, screen), `${view}: ${name} is inside the window`)
          .toBe(true);
      }
      expect
        .soft(overlapping(items), `${view}: header items that overlap`)
        .toEqual([]);
      expect
        .soft(await sidewaysScroll(page), `${view}: sideways scroll`)
        .toBeLessThanOrEqual(0);
    }
  } finally {
    await close();
  }
});

for (const { how, width, height } of [
  { how: "browser", width: 2100, height: 1200 },
  { how: "page", width: 1024, height: 800 },
] as const) {
  const by = how === "browser" ? "the browser's text size" : "the page's text";

  test(`Confirm with ${by} at 200% on a ${width}px screen Week's day names, hours and blocks and the side column's words don't collide or spill`, async ({}, testInfo) => {
    test.skip(onPhone(), "Sets its own screen size, so it runs once");
    test.setTimeout(120_000);
    const { event, page, close } = await withLargeText(how, "BigWeek", {
      viewport: { width, height },
    });
    try {
      await open(page, "week", `${testMonth()}-12`);
      const block = main(page).getByRole("button", {
        name: new RegExp(event.title),
      });
      await expect(block).toBeAttached();
      await enlarge(page, how);
      await shot(page, testInfo, `large-text-week-${how}-${width}`);

      // Day headers. The week can scroll sideways inside its box, so a day may
      // start out of view and is brought into it.
      const days = main(page).getByRole("button", {
        name: /open in Day view$/,
      });
      await expect(days).toHaveCount(7);
      for (const day of await days.all()) {
        await expect
          .soft(day)
          .toHaveAccessibleName(
            /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d{1,2} ?, open in Day view$/,
          );
        await day.evaluate((el) =>
          el.scrollIntoView({ block: "nearest", inline: "center" }),
        );
        const label = (await day.textContent())!.split(",")[0]!.trim();
        const words = await wordsSeen(day, "text");
        expect.soft(words, `${label} can be seen`).not.toBeNull();
        if (words) {
          expect
            .soft(
              inside(words, await rectOf(day)),
              `${label} stays in its own column`,
            )
            .toBe(true);
        }
        expect.soft(await cutShort(day), `${label} is cut off`).toEqual([]);
      }
      // All seven, read together at one place of the scroll.
      const headers = await days.evaluateAll((all) =>
        all.map((el) => {
          const rects: DOMRect[] = [];
          const shown: string[] = [];
          const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let node = walk.nextNode(); node; node = walk.nextNode()) {
            const parent = node.parentElement!;
            // Words for screen readers alone sit in a box a pixel wide.
            const hidden =
              getComputedStyle(parent).position === "absolute" &&
              parent.clientWidth <= 1;
            if (hidden || !node.textContent!.trim()) continue;
            shown.push(node.textContent!.trim());
            const range = document.createRange();
            range.selectNodeContents(node);
            rects.push(...range.getClientRects());
          }
          const tops: number[] = [];
          for (const { top } of rects) {
            if (!tops.some((t) => Math.abs(t - top) < 8)) tops.push(top);
          }
          return {
            words: shown.join(" "),
            lines: tops.length,
            left: Math.min(...rects.map((r) => r.left)),
            right: Math.max(...rects.map((r) => r.right)),
            top: Math.min(...rects.map((r) => r.top)),
            bottom: Math.max(...rects.map((r) => r.bottom)),
          };
        }),
      );
      expect
        .soft(
          overlapping(headers.map((h): [string, Rect] => [h.words, h])),
          "day names that overlap",
        )
        .toEqual([]);
      // The day's name has as many letters, and as many lines, in all seven.
      const forms = headers.map(
        (h) =>
          `${h.words.match(/^\D+/)![0].trim().length} letters, ${h.lines} lines`,
      );
      expect.soft(new Set(forms).size, `forms: ${forms.join("; ")}`).toBe(1);
      // The header is still over its own day's events.
      const over = await rectOf(
        main(page).getByRole("button", { name: weekHeaderName(12) }),
      );
      const placed = await rectOf(block);
      expect
        .soft(
          placed.left >= over.left - 4 && placed.right <= over.right + 4,
          "the event sits under its day's header",
        )
        .toBe(true);
      expect
        .soft(await sidewaysScroll(page), "the page scrolls sideways")
        .toBeLessThanOrEqual(0);

      // Hours.
      const gutter = main(page)
        .getByText("3 AM", { exact: true })
        .locator("..");
      const column = await rectOf(gutter);
      const hours = await gutter.evaluate((el) =>
        [...el.children]
          .filter((child) => child.textContent!.trim())
          .map((child) => {
            const range = document.createRange();
            range.selectNodeContents(child);
            const rects = [...range.getClientRects()];
            const tops: number[] = [];
            for (const { top } of rects) {
              if (!tops.some((t) => Math.abs(t - top) < 8)) tops.push(top);
            }
            return {
              name: child.textContent!,
              lines: tops.length,
              left: Math.min(...rects.map((r) => r.left)),
              right: Math.max(...rects.map((r) => r.right)),
              top: Math.min(...rects.map((r) => r.top)),
              bottom: Math.max(...rects.map((r) => r.bottom)),
            };
          }),
      );
      expect(hours.length).toBeGreaterThan(20);
      expect
        .soft(
          hours.filter((h) => h.lines !== 1).map((h) => h.name),
          "hour labels not on one line",
        )
        .toEqual([]);
      expect
        .soft(
          hours
            .filter(
              (h) => h.left < column.left - 1 || h.right > column.right + 1,
            )
            .map((h) => h.name),
          "hour labels outside the gutter",
        )
        .toEqual([]);
      expect
        .soft(
          hours
            .filter((h, i) => i > 0 && h.top < hours[i - 1]!.bottom - 1)
            .map((h) => h.name),
          "hour labels that overlap the one before",
        )
        .toEqual([]);

      // The block's title and time.
      const collided = await block.evaluate((el) => {
        const clipped = (part: Element) => {
          const rects: DOMRect[] = [];
          const walk = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
          for (let node = walk.nextNode(); node; node = walk.nextNode()) {
            const parent = node.parentElement!;
            if (parent.clientWidth <= 1 && parent.offsetWidth <= 1) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            rects.push(...range.getClientRects());
          }
          return rects;
        };
        // The lines a block draws: its title, then its time.
        const lines = [...el.children].filter(
          (child) => getComputedStyle(child).position !== "absolute",
        );
        const found: string[] = [];
        lines.forEach((line, i) => {
          for (const next of lines.slice(i + 1)) {
            const collide = clipped(line).some((a) =>
              clipped(next).some(
                (b) =>
                  a.top < b.bottom - 2 &&
                  b.top < a.bottom - 2 &&
                  a.left < b.right - 1 &&
                  b.left < a.right - 1,
              ),
            );
            if (collide) {
              found.push(`${line.textContent} and ${next.textContent}`);
            }
          }
        });
        return found;
      });
      expect.soft(collided, "a block's lines that overlap").toEqual([]);

      // The side column.
      const aside = page.getByRole("complementary", {
        name: "Your sign-ups and free time",
      });
      // At 1024px the column gives way to a popover (the 2100px screen holds it).
      if (!(await aside.count())) {
        await shot(page, testInfo, `large-text-week-${how}-${width}-no-column`);
        return;
      }
      // Nobody has signed this member up for anything, and the box says so.
      const none = aside.getByText("No upcoming sign-ups.");
      await none.scrollIntoViewIfNeeded();
      expect
        .soft(await cutShort(none), "the empty box's words are cut off")
        .toEqual([]);
      expect
        .soft(
          inside((await wordsSeen(none, "text"))!, await rectOf(aside)),
          "the empty box's words stay in the column",
        )
        .toBe(true);
      // The box that asks to connect Google Calendar comes with calendar
      // reading.
      if (reading()) {
        const connect = aside.getByRole("link", {
          name: "Connect Google Calendar",
        });
        await connect.scrollIntoViewIfNeeded();
        const card = await rectOf(
          connect.locator("xpath=ancestor::section[1]"),
        );
        expect
          .soft(
            inside(await rectOf(connect), card),
            "Connect Google Calendar is inside its box",
          )
          .toBe(true);
        expect
          .soft(
            await cutShort(connect),
            "Connect Google Calendar's words are cut off",
          )
          .toEqual([]);
        const words = (await wordsSeen(connect, "text"))!;
        expect
          .soft(
            inside(words, await rectOf(connect)),
            "the words stay inside the button",
          )
          .toBe(true);
      }
      const spacing = await aside.locator("p").evaluateAll((all) =>
        all.map((p) => {
          const style = getComputedStyle(p);
          const line = parseFloat(style.lineHeight);
          return {
            words: p.textContent,
            ratio: Number.isNaN(line) ? 1.2 : line / parseFloat(style.fontSize),
          };
        }),
      );
      expect(spacing.length).toBeGreaterThan(0);
      expect
        .soft(
          spacing.filter((p) => p.ratio < 1.2),
          "small text with lines closer than 1.2 times its size",
        )
        .toEqual([]);
    } finally {
      await close();
    }
  });
}

test("Confirm at normal text size the hour gutter is 52px (36px on a phone), an hour 48px tall and the side column 296px wide", async ({
  browser,
}) => {
  await makeCalendarEvent();
  const { context, page } = await asNewMember(browser, "Normal");
  try {
    // The side column needs a wider window than the default to have its room.
    if (!isPhone(page)) await wide(page);
    await open(page, isPhone(page) ? "day" : "week", `${testMonth()}-12`);
    const three = main(page).getByText("3 AM", { exact: true });
    await expect(three).toBeAttached();
    // A phone shows the wider screen's layout for a moment before its own.
    await expect
      .poll(async () => (await three.locator("..").boundingBox())?.width)
      .toBe(isPhone(page) ? 36 : 52);
    const four = main(page).getByText("4 AM", { exact: true });
    // The hours scroll into place on opening, so measure once they've stopped.
    await expect
      .poll(async () =>
        Math.round(
          (await four.boundingBox())!.y - (await three.boundingBox())!.y,
        ),
      )
      .toBe(48);
    if (!isPhone(page)) {
      const aside = page.getByRole("complementary", {
        name: "Your sign-ups and free time",
      });
      expect((await aside.boundingBox())!.width).toBe(296);
    }
  } finally {
    await closeContext(context);
  }
});

test("Confirm with the page's text at 200% on a 1024px screen the Events title is whole and its actions sit inside the window on the line below", async ({}, testInfo) => {
  test.skip(onPhone(), "Sets its own screen size, so it runs once");
  test.setTimeout(120_000);
  const { context, close } = await largeTextBrowser("page", {
    viewport: { width: 1024, height: 800 },
  });
  try {
    await signIn(context, SEEDED.exec);
    const page = await context.newPage();
    await open(page, "month", `${testMonth()}-01`);
    const title = page.getByRole("heading", { level: 1, name: "Events" });
    // At 1024px the right column has given way, so its button reads Show.
    const hide = `Show ${column()}`;
    const actions = [
      [hide, page.getByRole("button", { name: hide })],
      ["New event", page.getByRole("link", { name: "New event" })],
    ] as const;
    await expect(actions[0][1]).toBeVisible();
    await enlarge(page, "page");
    await shot(page, testInfo, "large-text-events-header");
    const screen = { left: 0, top: 0, right: 1024, bottom: 800 };
    expect.soft(await cutShort(title), "the title is cut off").toEqual([]);
    const words = (await wordsSeen(title, "text"))!;
    expect
      .soft(inside(words, screen), "the title is inside the window")
      .toBe(true);
    // The actions go below the title when they don't fit beside it. With
    // calendar reading off, the button's label is shorter and they may fit.
    let needed = words.right - words.left;
    for (const [, at] of actions) {
      const box = await rectOf(at);
      needed += 8 + box.right - box.left;
    }
    const room = await page.getByRole("main").evaluate((el) => {
      const style = getComputedStyle(el);
      return (
        el.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight)
      );
    });
    const mayShareTheRow = !reading() && needed <= room;
    const items: [string, Rect][] = [["the title", words]];
    for (const [name, at] of actions) {
      await expect.soft(at, `${name} shows`).toBeVisible();
      const box = await rectOf(at);
      expect
        .soft(inside(box, screen), `${name} is inside the window`)
        .toBe(true);
      if (!mayShareTheRow) {
        expect
          .soft(box.top, `${name} is on the line below the title`)
          .toBeGreaterThanOrEqual(words.bottom - 1);
      }
      expect.soft(await cutShort(at), `${name} is cut off`).toEqual([]);
      items.push([name, box]);
    }
    expect.soft(overlapping(items), "header items that overlap").toEqual([]);
  } finally {
    await close();
  }
});

// Month with more on a day than a small cell holds. Every test has a month of
// its own, and these use the 10th, which always has a week under it.

/** That many events on the 10th, an hour apart, on one calendar; their titles in time order. */
async function fillTheTenth(count: number) {
  const calendar = await makeCalendar();
  const titles: string[] = [];
  for (let i = 0; i < count; i++) {
    const hour = 8 + i;
    const at = (h: number) =>
      `${testMonth()}-10T${String(h).padStart(2, "0")}:00`;
    const made = await makeCalendarEvent({
      calendar,
      starts: at(hour),
      ends: at(hour + 1),
    });
    titles.push(made.title);
  }
  return titles;
}

const theTenth = (page: Page) =>
  page.getByRole("grid").locator(tenthCell(page));

// Without the grid in front, so that it can also be looked for inside a week.
const tenthCell = (page: Page) =>
  page
    .getByRole("gridcell")
    .filter({ hasText: `${dayLabel(testMonth(), 10)}, ` });

/**
 * What a day's cell draws: anything that leaves the cell, and each of its
 * pieces of text as shown whole, cut off at the top or bottom, or not at all.
 * Text for screen readers only is left out. Being scrolled out of the grid's
 * view doesn't matter here: only the cell and what's inside it can cut.
 */
const drawn = (cell: Locator) =>
  cell.evaluate((root) => {
    const box = root.getBoundingClientRect();
    const hidden = (el: Element) => {
      for (let at: Element | null = el; at; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (style.visibility === "hidden") return true;
        if (style.position === "absolute" && at.clientWidth <= 1) return true;
        if (at === root) return false;
      }
      return false;
    };
    const clip = (rect: DOMRect, from: Element | null) => {
      let { left, top, right, bottom } = rect;
      for (let at = from; at && root.contains(at); at = at.parentElement) {
        if (getComputedStyle(at).overflowY === "visible") continue;
        const by = at.getBoundingClientRect();
        left = Math.max(left, by.left);
        right = Math.min(right, by.right);
        top = Math.max(top, by.top);
        bottom = Math.min(bottom, by.bottom);
      }
      return { left, top, right, bottom };
    };
    const spills: string[] = [];
    const check = (rect: DOMRect, from: Element | null, what: string) => {
      const seen = clip(rect, from);
      if (seen.right <= seen.left || seen.bottom <= seen.top) return;
      if (
        seen.left < box.left - 1 ||
        seen.right > box.right + 1 ||
        seen.top < box.top - 1 ||
        seen.bottom > box.bottom + 1
      )
        spills.push(what);
    };
    for (const el of root.querySelectorAll("*")) {
      if (!hidden(el))
        check(
          el.getBoundingClientRect(),
          el.parentElement,
          el.textContent?.trim() || el.tagName,
        );
    }
    const text: {
      words: string;
      shown: "whole" | "cut" | "none";
      top: number;
    }[] = [];
    // One piece per element: "+" and "3" can be two text nodes of one line.
    const pieces = new Map<Element, Node[]>();
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const parent = node.parentElement!;
      if (!node.textContent!.trim() || hidden(parent)) continue;
      pieces.set(parent, [...(pieces.get(parent) ?? []), node]);
    }
    for (const [parent, nodes] of pieces) {
      const words = nodes
        .map((n) => n.textContent)
        .join("")
        .trim();
      const range = document.createRange();
      range.setStartBefore(nodes[0]!);
      range.setEndAfter(nodes.at(-1)!);
      const rect = range.getBoundingClientRect();
      check(rect, parent, words);
      const seen = clip(rect, parent);
      const height = Math.min(seen.bottom, box.bottom) - seen.top;
      text.push({
        words,
        shown:
          rect.height === 0 || height <= 0
            ? "none"
            : height >= rect.height - 1.5
              ? "whole"
              : "cut",
        top: rect.top,
      });
    }
    return { spills, text };
  });

/** The day's cell ends where its week does, and no week runs into the next. */
async function weeksStayApart(page: Page) {
  const rows = page
    .getByRole("grid")
    .getByRole("row")
    .filter({ has: page.getByRole("gridcell") });
  const boxes = await Promise.all((await rows.all()).map(rectOf));
  expect(boxes.length).toBeGreaterThan(3);
  boxes.slice(1).forEach((row, i) => {
    expect(
      boxes[i]!.bottom,
      `week ${i + 1} runs into the next`,
    ).toBeLessThanOrEqual(row.top + 1);
  });
  const week = rows.filter({ has: tenthCell(page) });
  expect(
    (await rectOf(theTenth(page))).bottom,
    "the day runs past its week",
  ).toBeLessThanOrEqual((await rectOf(week)).bottom + 1);
}

/**
 * A day drawn as on a phone: titles shown whole, then "+N" for all the ones
 * that aren't, with nothing half shown or outside the cell.
 */
async function phoneDayCountsTheRest(page: Page, atLeast: number) {
  const button = theTenth(page).getByRole("button", {
    name: /, \d+ events, open in Day view$/,
  });
  await expect(button).toBeAttached();
  await expect(async () => {
    const total = Number(
      (await theTenth(page).textContent())!.match(/, (\d+) events/)![1],
    );
    expect(total, "the day's name counts them all").toBeGreaterThanOrEqual(
      atLeast,
    );
    const { spills, text } = await drawn(theTenth(page));
    expect(spills, "what leaves the day's cell").toEqual([]);
    expect(
      text.filter((t) => t.shown === "cut").map((t) => t.words),
      "lines cut in half",
    ).toEqual([]);
    const shown = text.filter((t) => t.shown === "whole");
    // Everything but the day's number and the count is a title.
    const titles = shown.filter((t) => !/^(10|\+\d+)$/.test(t.words));
    expect(titles.length, "titles shown").toBeLessThan(total);
    const last = shown.reduce((a, b) => (b.top > a.top ? b : a));
    expect(last.words, "the last line counts what isn't shown").toBe(
      `+${total - titles.length}`,
    );
  }).toPass({ timeout: 15_000 });
  await weeksStayApart(page);
}

test("Confirm on a phone a Month day with more events than fit ends in +N for the ones not shown, inside its cell", async ({
  browser,
}, testInfo) => {
  test.skip(!onPhone(), "Phone rules");
  test.setTimeout(120_000);
  await fillTheTenth(12);
  const { context, page } = await asNewMember(browser, "FullDay");
  try {
    await open(page, "month");
    await phoneDayCountsTheRest(page, 12);
    await shot(page, testInfo, "month-full-day-phone");
  } finally {
    await closeContext(context);
  }
});

test("Confirm with the browser's text size at 200% a phone's full Month day stays inside its cell and counts what isn't shown", async ({}, testInfo) => {
  test.skip(!onPhone(), "Phone rules");
  test.setTimeout(120_000);
  await fillTheTenth(8);
  const { context, close } = await largeTextBrowser("browser", {
    ...devices["Pixel 7"],
    viewport: { width: 390, height: 844 },
  });
  try {
    await signIn(context, SEEDED.exec);
    const page = await context.newPage();
    await open(page, "month");
    await expect(theTenth(page)).toBeAttached();
    await enlarge(page, "browser");
    await shot(page, testInfo, "large-text-month-phone");
    await phoneDayCountsTheRest(page, 8);
  } finally {
    await close();
  }
});

test("Confirm with the page's text at 200% on a 1024px screen a narrow Month day shows titles and +N, and the whole day opens Day view", async ({}, testInfo) => {
  test.skip(onPhone(), "Sets its own screen size, so it runs once");
  test.setTimeout(120_000);
  const titles = await fillTheTenth(8);
  const { context, close } = await largeTextBrowser("page", {
    viewport: { width: 1024, height: 800 },
  });
  try {
    await signIn(context, SEEDED.exec);
    const page = await context.newPage();
    await open(page, "month");
    await expect(theTenth(page)).toBeAttached();
    await enlarge(page, "page");
    await theTenth(page).scrollIntoViewIfNeeded();
    await shot(page, testInfo, "large-text-month-narrow");
    expect(
      (await theTenth(page).boundingBox())!.width,
      "the day is a narrow one",
    ).toBeLessThan(128);
    await phoneDayCountsTheRest(page, 8);
    const { text } = await drawn(theTenth(page));
    expect(
      text
        .filter((t) => t.shown !== "none" && !/^(10|\+\d+)$/.test(t.words))
        .filter((t) => !titles.includes(t.words))
        .map((t) => t.words),
      "anything but titles in the day",
    ).toEqual([]);

    // The whole day is the one thing to tap or click.
    await expect(theTenth(page).getByRole("button")).toHaveCount(1);
    await expect(theTenth(page).getByRole("link")).toHaveCount(0);
    await clickReady(theTenth(page).getByRole("button"));
    await expect(page).toHaveURL(/view=day/);
    await expect(page).toHaveURL(new RegExp(`date=${testMonth()}-10`));
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } finally {
    await close();
  }
});

test("Confirm with the page's text at 200% a Month day at least 128px wide shows each entry's dot, time and title, then 2 more", async ({}, testInfo) => {
  test.skip(onPhone(), "Sets its own screen size, so it runs once");
  test.setTimeout(120_000);
  const titles = await fillTheTenth(5);
  const { context, close } = await largeTextBrowser("page", {
    viewport: { width: 2400, height: 1200 },
  });
  try {
    await signIn(context, SEEDED.exec);
    const page = await context.newPage();
    await open(page, "month");
    await expect(theTenth(page)).toBeAttached();
    await enlarge(page, "page");
    await theTenth(page).scrollIntoViewIfNeeded();
    await shot(page, testInfo, "large-text-month-wide");
    expect(
      (await theTenth(page).boundingBox())!.width,
      "the day is a wide one",
    ).toBeGreaterThanOrEqual(128);
    const times = ["8 AM", "9 AM", "10 AM"];
    await expect(async () => {
      const { spills, text } = await drawn(theTenth(page));
      expect(spills, "what leaves the day's cell").toEqual([]);
      const whole = text.filter((t) => t.shown === "whole").map((t) => t.words);
      for (const words of [...titles.slice(0, 3), ...times, "2 more"]) {
        expect(whole).toContain(words);
      }
    }).toPass({ timeout: 15_000 });
    for (const [i, time] of times.entries()) {
      const line = theTenth(page).getByRole("button", {
        name: new RegExp(titles[i]!),
      });
      expect(
        await cutShort(line.getByText(time, { exact: true })),
        `${time} is cut off`,
      ).toEqual([]);
      // The calendar's dot: a small round mark with no words.
      const dots = await line.evaluate(
        (el) =>
          [...el.querySelectorAll("span")].filter((mark) => {
            const box = mark.getBoundingClientRect();
            return (
              !mark.textContent &&
              box.width >= 4 &&
              Math.abs(box.width - box.height) < 1 &&
              parseFloat(getComputedStyle(mark).borderTopLeftRadius) > 0
            );
          }).length,
      );
      expect(dots, `the dot of the ${time} event`).toBe(1);
    }
    expect(
      await cutShort(theTenth(page).getByText("2 more", { exact: true })),
      "2 more is cut off",
    ).toEqual([]);
    await weeksStayApart(page);
  } finally {
    await close();
  }
});

test("Confirm Month's weekday row shows first letters when the names don't fit and whole names apart when they do, each column still named for its day", async ({}, testInfo) => {
  test.skip(onPhone(), "Sets its own screen size, so it runs once");
  test.setTimeout(120_000);
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const { context, close } = await largeTextBrowser("page", {
    viewport: { width: 1024, height: 800 },
  });
  try {
    await signIn(context, SEEDED.exec);
    const page = await context.newPage();
    await open(page, "month");
    const headers = page.getByRole("grid").getByRole("columnheader");
    await expect(headers).toHaveCount(7);
    await enlarge(page, "page");
    for (const { width, shows } of [
      // At 1024px neither column is beside the calendar, so it is wide enough
      // for the names at twice the size, and the seven change together.
      { width: 1024, shows: days },
      { width: 2400, shows: days },
    ]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(async () => {
        const words: string[] = [];
        for (const header of await headers.all()) {
          const { spills, text } = await drawn(header);
          expect(spills, `what leaves its column at ${width}px`).toEqual([]);
          words.push(
            text
              .filter((t) => t.shown !== "none")
              .map((t) => t.words)
              .join(""),
          );
        }
        expect(words, `the weekday row at ${width}px`).toEqual(shows);
      }).toPass({ timeout: 15_000 });
      for (const [i, day] of days.entries()) {
        const header = headers.nth(i);
        await expect(header).toHaveAccessibleName(day);
        const box = await rectOf(header);
        const word = (await wordsSeen(header, "text"))!;
        expect(
          Math.min(word.left - box.left, box.right - word.right),
          `room beside ${day} at ${width}px`,
        ).toBeGreaterThanOrEqual(1.5);
      }
      await shot(page, testInfo, `weekday-row-${width}`);
    }
  } finally {
    await close();
  }
});

test("Confirm in a short desktop window a Month day with three events keeps them inside its cell and the weeks scroll in the box", async ({
  browser,
}, testInfo) => {
  test.skip(onPhone(), "Desktop rules");
  const titles = await fillTheTenth(3);
  const { context, page } = await asNewMember(browser, "ShortMonth");
  try {
    await page.setViewportSize({ width: 1280, height: 500 });
    await open(page, "month");
    await expect(theTenth(page)).toBeAttached();
    await expect(async () => {
      const { spills, text } = await drawn(theTenth(page));
      expect(spills, "what leaves the day's cell").toEqual([]);
      const whole = text.filter((t) => t.shown === "whole").map((t) => t.words);
      for (const title of titles) expect(whole).toContain(title);
    }).toPass({ timeout: 15_000 });
    await weeksStayApart(page);
    // How far the box holding the weeks, inside the grid, can scroll.
    const scrolls = await theTenth(page).evaluate((cell) => {
      for (let at = cell.parentElement; at; at = at.parentElement) {
        const { overflowY } = getComputedStyle(at);
        if (overflowY === "auto" || overflowY === "scroll") {
          return at.scrollHeight - at.clientHeight;
        }
        if (at.getAttribute("role") === "grid") break;
      }
      return 0;
    });
    expect(scrolls, "the weeks scroll inside the box").toBeGreaterThan(0);
    await shot(page, testInfo, "short-window-month");
  } finally {
    await closeContext(context);
  }
});

/**
 * Where the box holding Month's weeks sits and how far it is scrolled; `more`
 * is how much doesn't fit in it, 0 when every week does.
 */
const weeksBox = (page: Page) =>
  page
    .getByRole("grid")
    .getByRole("gridcell")
    .first()
    .evaluate((cell) => {
      for (let at = cell.parentElement; at; at = at.parentElement) {
        const { overflowY } = getComputedStyle(at);
        if (overflowY === "auto" || overflowY === "scroll") {
          const box = at.getBoundingClientRect();
          return {
            at: at.scrollTop,
            more: at.scrollHeight - at.clientHeight,
            top: box.top,
            bottom: box.bottom,
          };
        }
        if (at.getAttribute("role") === "grid") break;
      }
      return { at: 0, more: 0, top: 0, bottom: 0 };
    });

/** Waits until the page answers clicks and keys, so what it does on load is done. */
async function ready(page: Page) {
  await expect
    .poll(
      () =>
        main(page).evaluate((el) =>
          Object.keys(el).some((key) => key.startsWith("__reactProps$")),
        ),
      { message: "the page has hydrated" },
    )
    .toBe(true);
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
}

// A desktop window so short that only a week or two of the month fit.
const SHORT = { width: 1280, height: 400 };

test("Confirm in a short window Month opens with today's week in view", async ({
  browser,
}, testInfo) => {
  test.skip(onPhone(), "Desktop rules");
  const { context, page } = await asNewMember(browser, "ThisWeek");
  try {
    await page.setViewportSize(SHORT);
    // No date: the current month. The server's clock can't be set from here,
    // so this holds whichever day it runs on.
    await page.goto("/events?view=month");
    await ready(page);
    const today = chapterToday("America/Los_Angeles");
    const cell = page
      .getByRole("grid")
      .getByRole("gridcell")
      .filter({
        hasText: `${dayLabel(today.slice(0, 7), Number(today.slice(8)))}, `,
      });
    await expect
      .poll(async () => (await weeksBox(page)).more, {
        message: "the weeks don't all fit",
      })
      .toBeGreaterThan(0);
    await expect(async () => {
      const box = await weeksBox(page);
      const day = await rectOf(cell);
      expect(day.top, "today starts in view").toBeGreaterThanOrEqual(
        box.top - 1,
      );
      expect(
        day.top + Math.min(day.bottom - day.top, box.bottom - box.top),
        "as much of today as the box holds is in view",
      ).toBeLessThanOrEqual(box.bottom + 1);
    }).toPass({ timeout: 15_000 });
    await shot(page, testInfo, "short-month-today");
  } finally {
    await closeContext(context);
  }
});

test("Confirm in a short window a month without today opens at its first week, and opening and closing an event leaves the scroll where it was", async ({
  browser,
}) => {
  test.skip(onPhone(), "Desktop rules");
  const event = await makeCalendarEvent({
    starts: `${testMonth()}-24T14:00`,
    ends: `${testMonth()}-24T16:00`,
  });
  const { context, page } = await asNewMember(browser, "FirstWeek");
  try {
    await page.setViewportSize(SHORT);
    await open(page, "month");
    await ready(page);
    const start = await weeksBox(page);
    expect(start.more, "the weeks don't all fit").toBeGreaterThan(0);
    expect(start.at, "scrolled to the first week").toBe(0);

    const entry = page
      .getByRole("grid")
      .getByRole("button", { name: new RegExp(event.title) });
    await entry.scrollIntoViewIfNeeded();
    const scrolled = (await weeksBox(page)).at;
    expect(scrolled).toBeGreaterThan(0);
    await clickReady(entry);
    const popover = page.getByRole("dialog", {
      name: new RegExp(event.title),
    });
    await expect(popover).toBeVisible();
    expect((await weeksBox(page)).at, "with the event open").toBe(scrolled);
    await page.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);
    await ready(page);
    expect((await weeksBox(page)).at, "with the event closed").toBe(scrolled);
  } finally {
    await closeContext(context);
  }
});

/** Whether the focused element is in Month's grid, and whether it is a box around its days. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    return {
      inGrid: !!at?.closest('[role="grid"]'),
      holdsDays:
        !!at && at !== document.body && !!at.querySelector('[role="gridcell"]'),
    };
  });

test("Confirm Month's weeks can be reached with Tab and scrolled with the arrow keys while they scroll, and add no Tab stop while they all fit", async ({
  browser,
}) => {
  test.skip(onPhone(), "Desktop rules");
  // An empty month, so nothing in the grid takes the focus but the grid's own.
  const { context, page } = await asNewMember(browser, "Keys");
  try {
    await page.setViewportSize(SHORT);
    await open(page, "month");
    await ready(page);
    expect((await weeksBox(page)).more).toBeGreaterThan(0);
    await main(page).getByRole("button", { name: "Today" }).focus();
    for (let i = 0; i < 6 && !(await focused(page)).inGrid; i++) {
      await page.keyboard.press("Tab");
    }
    expect((await focused(page)).inGrid, "Tab reaches the weeks").toBe(true);
    await page.keyboard.press("ArrowDown");
    await expect
      .poll(async () => (await weeksBox(page)).at, {
        message: "the arrow key scrolls the weeks",
      })
      .toBeGreaterThan(0);

    // Tall enough for every week.
    await page.setViewportSize({ width: 1280, height: 1400 });
    await open(page, "month");
    await ready(page);
    await expect.poll(async () => (await weeksBox(page)).more).toBe(0);
    await main(page).getByRole("button", { name: "Today" }).focus();
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      expect(
        (await focused(page)).holdsDays,
        "Tab stops on the box of weeks",
      ).toBe(false);
    }
  } finally {
    await closeContext(context);
  }
});

test("Confirm with the page's text at 200% in a window shorter than a week Month opens at the top of today's week, its dates in view", async ({
  browser,
}, testInfo) => {
  test.skip(onPhone(), "Desktop rules");
  test.setTimeout(120_000);
  const { context, page } = await asNewMember(browser, "TallWeek");
  try {
    // Large before the page draws, so it is large when Month first scrolls.
    await page.addInitScript(() => {
      const enlarge = () => {
        const root = document.documentElement;
        if (root && root.style.fontSize !== "200%") {
          root.style.fontSize = "200%";
        }
      };
      enlarge();
      new MutationObserver(enlarge).observe(document, {
        childList: true,
        subtree: true,
      });
    });
    await page.setViewportSize({ width: 1024, height: 600 });
    // The server's clock can't be set from here, so this holds on any date.
    const today = chapterToday("America/Los_Angeles");
    const number = Number(today.slice(8));
    // Without the grid in front, so that it can also be looked for in a week.
    const day = page
      .getByRole("gridcell")
      .filter({ hasText: `${dayLabel(today.slice(0, 7), number)}, ` });
    const cell = page.getByRole("grid").locator(day);
    const week = page.getByRole("grid").getByRole("row").filter({ has: day });
    const load = async () => {
      await page.goto("/events?view=month");
      await ready(page);
      await expect(cell).toBeAttached();
      expect(
        await page.evaluate(
          () => getComputedStyle(document.documentElement).fontSize,
        ),
      ).toBe("32px");
    };
    const sizes = async () => {
      const box = await weeksBox(page);
      const row = await rectOf(week);
      return { box: box.bottom - box.top, week: row.bottom - row.top };
    };

    // How tall the window must be for the week not to fit is measured, and
    // the page loaded again at that height, to open as it would there.
    await load();
    const first = await sizes();
    const height = Math.round(600 + (first.week - 40) - first.box);
    await page.setViewportSize({ width: 1024, height });
    await load();
    const now = await sizes();
    expect(now.week, "the week is taller than the box").toBeGreaterThan(
      now.box,
    );

    await expect(async () => {
      const box = await weeksBox(page);
      expect(
        Math.abs((await rectOf(week)).top - box.top),
        "today's week starts at the top of the box",
      ).toBeLessThanOrEqual(2);
      const date = await rectOf(
        cell.getByText(String(number), { exact: true }),
      );
      expect(date.top, "today's date is in view").toBeGreaterThanOrEqual(
        box.top - 1,
      );
      expect(date.bottom, "today's date is in view").toBeLessThanOrEqual(
        box.bottom + 1,
      );
    }).toPass({ timeout: 15_000 });
    await shot(page, testInfo, "tall-week-today");
  } finally {
    await closeContext(context);
  }
});

test("Confirm Events opened with no view or date puts the member's view and today's date in the address, from a link and from the menu", async ({
  browser,
}) => {
  const { context, page } = await asNewMember(browser, "Address");
  try {
    const view = isPhone(page) ? "list" : "month";
    const added = async () => {
      await expect(page).toHaveURL(new RegExp(`[?&]view=${view}(&|$)`));
      await expect(page).toHaveURL(/[?&]date=\d{4}-\d{2}-\d{2}(&|$)/);
      await expect(main(page)).toBeVisible();
    };
    await page.goto("/events");
    await added();
    await page.goto("/");
    await clickMenu(page, "Events");
    await added();
  } finally {
    await closeContext(context);
  }
});

// ---- one requirement's events ------------------------------------------------

/** A member of a type of their own, who owes each requirement given. */
async function owes(...requirementIds: string[]) {
  const type = await makeAccountType(`Credit type ${tag()}`);
  const member = await makeMember({
    lastName: `Credit${tag()}`,
    signIn: true,
    typeId: type.id,
  });
  for (const requirementId of requirementIds) {
    await getDb().insert(requirementTargets).values({
      requirementId,
      termId: THIS_TERM,
      accountTypeId: type.id,
      amount: 600,
    });
  }
  return { member, type };
}

/** A time that many hours from now, as the chapter's wall clock reads it. */
async function hoursFromNow(hours: number) {
  const { timeZone } = await getChapterSettings(getDb());
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    dateStyle: "short",
    timeStyle: "short",
  })
    .format(new Date(Date.now() + hours * 3_600_000))
    .replace(" ", "T");
}

const creditChip = (page: Page, name: string) =>
  page.getByRole("main").getByRole("link", {
    name: `Remove filter: gives credit for ${name}`,
    exact: true,
  });

test("Confirm a requirement's events list only what the member can still sign up for, under Today to the term's last day, and removing the chip opens Events as they left it", async ({
  browser,
}, testInfo) => {
  const calendar = await makeCalendar("red");
  const { member, type } = await owes(calendar.requirementId);
  const outsiders = await makeAccountType(`Outsiders ${tag()}`);
  // Tomorrow afternoon: an event a few hours from now can cross midnight, and
  // then has a row on each day.
  const tomorrow = (await hoursFromNow(24)).slice(0, 10);
  const soon = {
    calendar,
    starts: `${tomorrow}T14:00`,
    ends: `${tomorrow}T16:00`,
    whoCanSee: { accountTypeIds: [type.id] },
  };
  const open_ = await makeCalendarEvent(soon);
  const full = await makeCalendarEvent(soon);
  const signedUp = await makeCalendarEvent(soon);
  const cancelled = await makeCalendarEvent(soon);
  const secret = await makeCalendarEvent({
    ...soon,
    whoCanSee: { accountTypeIds: [outsiders.id] },
  });
  const other = await makeMember({ lastName: `Taker${tag()}` });
  await getDb()
    .update(events)
    .set({ attendanceLimit: 1 })
    .where(eq(events.id, full.id));
  await getDb()
    .insert(eventSignUps)
    .values({ eventId: full.id, memberId: other.id });
  await signUpForEvent(getDb(), { memberId: member.id }, { id: signedUp.id });
  await cancelEvent(
    getDb(),
    { memberId: await execMemberId() },
    { id: cancelled.id, message: "Rain." },
  );
  await saveCalendarView(
    getDb(),
    { memberId: member.id },
    { screen: onPhone() ? "phone" : "large", view: "day" },
  );
  const [term] = await getDb()
    .select({ endsOn: terms.endsOn })
    .from(terms)
    .where(eq(terms.id, THIS_TERM));
  const last = new Date(`${term!.endsOn}T12:00:00Z`).toLocaleDateString(
    "en-US",
    { month: "short", day: "numeric", timeZone: "UTC" },
  );

  const { context, page } = await signedInPage(browser, member.email);
  try {
    await page.goto("/events");
    await chooseShow(page, "Your sign-ups");
    await expect(page).toHaveURL(/show=signed-up/);
    await getDb()
      .insert(hiddenChapterCalendars)
      .values({ memberId: member.id, calendarId: calendar.id });

    await page.goto(`/events?credit=${calendar.requirementId}`);
    await expect(period(page)).toHaveText(`Today to ${last}`);
    const row = (title: string) =>
      main(page).getByRole("listitem").filter({ hasText: title });
    await expect(row(open_.title)).toBeVisible();
    await expect(
      row(full.title).getByText("Full", { exact: true }),
    ).toBeVisible();
    for (const gone of [signedUp, cancelled, secret]) {
      // Only the calendar: desktop's column beside it lists their sign-ups.
      await expect(main(page).getByText(gone.title)).toHaveCount(0);
    }
    for (const role of ["button", "link"] as const) {
      await expect(
        main(page).getByRole(role, { name: /^(Today|Previous|Next)$/ }),
      ).toHaveCount(0);
    }
    await expect(page.getByRole("radiogroup", { name: "View" })).toHaveCount(0);
    await expect(filterButton(page)).toHaveCount(0);
    await expect(showChip(page, "Your sign-ups")).toHaveCount(0);
    const chip = creditChip(page, calendar.name);
    await expect(chip).toContainText(`Gives credit for ${calendar.name}`);
    await shot(page, testInfo, "one-requirements-events");

    await clickUntil(chip, () => expect(page).not.toHaveURL(/credit=/));
    await expect(showChip(page, "Your sign-ups")).toBeVisible();
    await expect(
      main(page).getByText(/^Showing \d+ of \d+ calendars\.$/),
    ).toBeVisible();
    expect(await currentView(page)).toBe("Day");
  } finally {
    await closeContext(context);
  }
});

test("Confirm a requirement with nothing to sign up for says so, mentions credit added by hand only where an officer can add it, and Show all events opens Events as they left it", async ({
  browser,
}, testInfo) => {
  const made = async (values: {
    kind: "hours" | "percentage";
    outsideCap?: number;
    handCreditBlocked?: boolean;
  }) => {
    const name = `Empty ${tag()}`;
    const [r] = await getDb()
      .insert(requirements)
      .values({ name, color: "green", ...values })
      .returning({ id: requirements.id });
    await getDb()
      .insert(requirementTerms)
      .values({ requirementId: r!.id, termId: THIS_TERM });
    return { id: r!.id, name };
  };
  const capped = await made({ kind: "hours", outsideCap: 300 });
  const uncapped = await made({ kind: "hours" });
  const blocked = await made({ kind: "hours", handCreditBlocked: true });
  const percentage = await made({ kind: "percentage" });
  const { member } = await owes(
    capped.id,
    uncapped.id,
    blocked.id,
    percentage.id,
  );
  const { context, page } = await signedInPage(browser, member.email);
  try {
    await page.goto("/events");
    await chooseShow(page, "Your sign-ups");
    await expect(page).toHaveURL(/show=signed-up/);
    // The calendar only: desktop's column has its own "Show all events".
    const inMain = main(page);
    const showAll = inMain.getByRole("button", { name: "Show all events" });
    for (const [r, hand] of [
      [capped, "outside the chapter, up to 5h this term."],
      [uncapped, "outside the chapter."],
      [blocked, null],
      [percentage, null],
    ] as const) {
      await page.goto(`/events?credit=${r.id}`);
      await expect(
        inMain.getByText(`No open events give ${r.name} credit.`),
      ).toBeVisible();
      const line = inMain.getByText(/An officer can also add credit for/);
      if (hand) {
        await expect(line).toHaveText(
          new RegExp(
            `^An officer can also add credit for ${r.name} ${hand.replaceAll(".", "\\.")}$`,
            "i",
          ),
        );
      } else {
        await expect(line).toHaveCount(0);
      }
      await expect(showAll).toBeVisible();
    }
    await shot(page, testInfo, "no-events-for-requirement");
    await clickUntil(showAll, () => expect(page).not.toHaveURL(/credit=/));
    await expect(showChip(page, "Your sign-ups")).toBeVisible();
    // Nothing was saved over their choice: a plain visit still has it.
    await page.goto("/events");
    await expect(showChip(page, "Your sign-ups")).toBeVisible();
  } finally {
    await closeContext(context);
  }
});

test("Confirm a requirement the member doesn't owe, or an unknown one, shows plain Events in one load and never shows its name", async ({
  browser,
}) => {
  const theirs = await makeCalendar();
  const { context, page } = await asNewMember(browser, "NotOwed");
  try {
    const loads = watchLoads(page, "redirects ignored");
    for (const id of [
      theirs.requirementId,
      "00000000-0000-4000-8000-000000000000",
    ]) {
      loads.restart();
      const answer = await page.goto(`/events?credit=${id}`);
      expect(answer?.status()).toBe(200);
      expect(await loads.settled(), `page loads for ${id}`).toBe(1);
      await expect(
        page.getByRole("heading", { name: "Events", level: 1 }),
      ).toBeVisible();
      await expect(filterEntry(page)).toBeVisible();
      // Not one requirement's list, which offers the way back to all events.
      await expect(
        main(page).getByRole("button", { name: "Show all events" }),
      ).toHaveCount(0);
      await expect(page.getByText(/No open events give/)).toHaveCount(0);
      await expect(page.getByText(/gives credit for/i)).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: /^Remove filter: gives credit/ }),
      ).toHaveCount(0);
      await expect(
        main(page).getByText(theirs.name).filter({ visible: true }),
      ).toHaveCount(0);
    }
  } finally {
    await closeContext(context);
  }
});

test("Confirm a requirement's events list one whose sign-ups haven't opened yet, saying when they open, and say nothing on an open one", async ({
  browser,
}, testInfo) => {
  const calendar = await makeCalendar("green");
  const { member, type } = await owes(calendar.requirementId);
  // Tomorrow afternoon: an event a few hours from now can cross midnight, and
  // then has a row on each day.
  const tomorrow = (await hoursFromNow(24)).slice(0, 10);
  const soon = {
    calendar,
    starts: `${tomorrow}T14:00`,
    ends: `${tomorrow}T16:00`,
    whoCanSee: { accountTypeIds: [type.id] },
  };
  const opens = `${tomorrow}T09:00`;
  const notOpen = await makeCalendarEvent({ ...soon, signUpsOpen: opens });
  const openNow = await makeCalendarEvent({
    ...soon,
    signUpsOpen: await hoursFromNow(-2),
  });
  const always = await makeCalendarEvent(soon);
  // The wall clock's own day, written out without moving zones.
  const at = new Date(`${opens}:00Z`);
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(
      at,
    );
  const day = `${part({ weekday: "short" })}, ${part({ month: "short", day: "numeric" })}`;
  // The time may be typeset with a narrow space before AM or PM.
  const time = new RegExp(
    part({ hour: "numeric", minute: "2-digit" }).replace(/\s+/g, "\\s*"),
  );

  const { context, page } = await signedInPage(browser, member.email);
  try {
    await page.goto(`/events?credit=${calendar.requirementId}`);
    const row = (title: string) =>
      main(page).getByRole("listitem").filter({ hasText: title });
    await expect(row(notOpen.title)).toContainText(`Sign-ups open ${day}`);
    // The row says the day alone.
    await expect(row(notOpen.title)).not.toContainText(time);
    for (const event of [openNow, always]) {
      await expect(row(event.title)).toBeVisible();
      await expect(row(event.title)).not.toContainText("Sign-ups open");
    }
    await shot(page, testInfo, "sign-ups-not-open-yet");
  } finally {
    await closeContext(context);
  }
});

/**
 * Events in the tests' own month whose sign-ups open on its first day, which is
 * a long way off: one the member can sign up for then, and three they can't.
 */
async function notOpenYet(month: string) {
  const calendar = await makeCalendar();
  const { member, type } = await owes(calendar.requirementId);
  const outsiders = await makeAccountType(`Outsiders ${tag()}`);
  // A day each, so that a month cell shows every one of them.
  const on = (day: number) => ({
    calendar,
    starts: `${month}-${day}T14:00`,
    ends: `${month}-${day}T16:00`,
    whoCanSee: { accountTypeIds: [type.id] },
    signUpsOpen: `${month}-01T09:00`,
  });
  const theirs = await makeCalendarEvent(on(24));
  const signedUp = await makeCalendarEvent(on(25));
  // Seen by the member's type too, but signed up for by the outsiders alone.
  const cannotJoin = await makeCalendarEvent({
    ...on(26),
    whoCanSee: { accountTypeIds: [type.id, outsiders.id] },
    whoCanSignUp: { accountTypeIds: [outsiders.id] },
  });
  const cancelled = await makeCalendarEvent(on(27));
  // An officer can put someone on the list before sign-ups open.
  await getDb()
    .insert(eventSignUps)
    .values({ eventId: signedUp.id, memberId: member.id });
  await cancelEvent(
    getDb(),
    { memberId: await execMemberId() },
    { id: cancelled.id, message: "Rain." },
  );
  return {
    member,
    theirs,
    others: [signedUp, cannotJoin, cancelled],
    day: dayLabel(month, 1),
  };
}

test("Confirm every List says the day sign-ups open, with no time, only on an event the member could sign up for then", async ({
  browser,
}, testInfo) => {
  const month = ownMonth();
  useMonth(month);
  try {
    const s = await notOpenYet(month);
    const { context, page } = await signedInPage(browser, s.member.email);
    try {
      await open(page, "list");
      const row = (title: string) =>
        main(page).getByRole("listitem").filter({ hasText: title });
      await expect(row(s.theirs.title)).toContainText(`Sign-ups open ${s.day}`);
      await expect(row(s.theirs.title)).not.toContainText(/9:00\s*AM/);
      for (const event of s.others) {
        await expect(row(event.title)).toBeVisible();
        await expect(row(event.title)).not.toContainText("Sign-ups open");
      }
      await shot(page, testInfo, "list-sign-ups-open");
    } finally {
      await closeContext(context);
    }
  } finally {
    useMonth(MONTH);
  }
});

test("Confirm the pop-up of an event whose sign-ups haven't opened says the day and time, with only Open event, and says nothing when the member couldn't sign up then", async ({
  browser,
}, testInfo) => {
  const month = ownMonth();
  useMonth(month);
  try {
    const s = await notOpenYet(month);
    const { context, page } = await signedInPage(browser, s.member.email);
    try {
      test.skip(isPhone(page), "Phones open the event page, not a pop-up");
      await open(page, "month");
      const popover = (title: string) =>
        page.getByRole("dialog", { name: new RegExp(title) });
      const openPopover = async (title: string) => {
        await clickUntil(
          page.getByRole("button", { name: new RegExp(title) }).first(),
          () => expect(popover(title)).toBeVisible(),
        );
        return popover(title);
      };

      const theirs = await openPopover(s.theirs.title);
      await expect(theirs).toContainText(
        new RegExp(`Sign-ups open ${s.day}, 9:00\\s*AM\\.`),
      );
      await expect(
        theirs.getByRole("link", { name: "Open event" }),
      ).toBeVisible();
      await expect(
        theirs.getByRole("button", { name: /Sign up|waiting list/i }),
      ).toHaveCount(0);
      await shot(page, testInfo, "pop-up-sign-ups-open");
      await page.keyboard.press("Escape");
      await expect(theirs).toHaveCount(0);

      for (const event of s.others) {
        const other = await openPopover(event.title);
        await expect(other).not.toContainText("Sign-ups open");
        await page.keyboard.press("Escape");
        await expect(other).toHaveCount(0);
      }
    } finally {
      await closeContext(context);
    }
  } finally {
    useMonth(MONTH);
  }
});

// Events that overlap in Day and Week. Each test uses the 20th of its own
// month, a week no other test fills and never a week the clocks change.

/** An event on the 20th, or another day, from one "hh:mm" to another; "24:00" is midnight. */
const timed = (
  calendar: Awaited<ReturnType<typeof makeCalendar>>,
  from: string,
  to: string,
  title?: string,
  day = 20,
) =>
  makeCalendarEvent({
    calendar,
    ...(title ? { title } : {}),
    starts: `${testMonth()}-${day}T${from}`,
    ends:
      to === "24:00"
        ? `${testMonth()}-${day + 1}T00:00`
        : `${testMonth()}-${day}T${to}`,
  });

async function boxOf(page: Page, title: string) {
  const found = gridBlock(page, title);
  await expect(found).toBeVisible();
  // The columns beside the calendar settle after the page opens and move the
  // grid with them, so take the box once it has stopped moving.
  let last = (await found.boundingBox())!;
  await expect
    .poll(async () => {
      const now = (await found.boundingBox())!;
      const same = now.x === last.x && now.width === last.width;
      last = now;
      return same;
    })
    .toBe(true);
  return last;
}

/** Day on a phone; Week and Day on a larger screen. */
const gridViews = (page: Page) => (isPhone(page) ? ["day"] : ["week", "day"]);

function near(actual: number, wanted: number, what: string, by = 2.5) {
  expect(
    Math.abs(actual - wanted),
    `${what}: ${actual}px, expected ${wanted}px`,
  ).toBeLessThanOrEqual(by);
}

/** The words a block shows: each text as far as the boxes clipping it let it. */
const shownWords = (block: Locator) =>
  block.evaluate((el) => {
    const shown: {
      text: string;
      left: number;
      right: number;
      bottom: number;
    }[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.nodeValue?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      let { left, right, top, bottom } = range.getBoundingClientRect();
      for (let box = node.parentElement; box; box = box.parentElement) {
        const style = getComputedStyle(box);
        if (style.overflowX !== "visible" || style.overflowY !== "visible") {
          const clip = box.getBoundingClientRect();
          left = Math.max(left, clip.left);
          right = Math.min(right, clip.right);
          top = Math.max(top, clip.top);
          bottom = Math.min(bottom, clip.bottom);
        }
        if (box === el) break;
      }
      // Words kept only for screen readers are clipped to a pixel.
      if (right - left > 1 && bottom - top > 1) {
        shown.push({ text: node.nodeValue, left, right, bottom });
      }
    }
    return shown;
  });

test("Confirm an event starting 45 minutes or more after one it overlaps is indented and drawn on top, and the earlier one keeps its width and its words above it", async ({
  browser,
}, testInfo) => {
  test.slow();
  const calendar = await makeCalendar();
  // Overlaps nothing, so it shows where a day's full width begins and ends.
  const alone = await timed(calendar, "09:00", "10:00");
  const earlier = await timed(calendar, "14:00", "17:00");
  const later = await timed(calendar, "15:00", "16:00");
  const first = await timed(calendar, "19:00", "21:00");
  const exactly = await timed(calendar, "19:45", "20:45");
  const { context, page } = await asNewMember(browser, "Indent");
  try {
    // A phone's own width; on a larger screen, a desktop and then a tablet.
    const screens = isPhone(page)
      ? [{ width: page.viewportSize()!.width, indent: 24 }]
      : [
          { width: 1280, indent: 24 },
          { width: 900, indent: 12 },
        ];
    for (const { width, indent } of screens) {
      await page.setViewportSize({
        width,
        height: page.viewportSize()!.height,
      });
      for (const view of gridViews(page)) {
        const at = `${view} at ${width}px`;
        await open(page, view, `${testMonth()}-20`);
        const full = await boxOf(page, alone.title);
        for (const [under, over] of [
          [earlier, later],
          [first, exactly],
        ] as const) {
          await boxOf(page, over.title);
          await gridBlock(page, over.title).scrollIntoViewIfNeeded();
          const a = await boxOf(page, under.title);
          const b = await boxOf(page, over.title);
          near(a.x, full.x, `${at}: the earlier block's left edge`);
          near(a.width, full.width, `${at}: the earlier block's width`);
          near(b.x - a.x, indent, `${at}: the later block's indent`);
          near(
            b.x + b.width,
            full.x + full.width,
            `${at}: the later block's right edge`,
          );
          const onTop = await gridBlock(page, over.title).evaluate(
            (el, point) =>
              el.contains(document.elementFromPoint(point.x, point.y)),
            { x: b.x + b.width / 2, y: b.y + b.height / 2 },
          );
          expect(onTop, `${at}: the later block is on top`).toBe(true);
          for (const word of await shownWords(gridBlock(page, under.title))) {
            expect(
              word.bottom,
              `${at}: "${word.text}" ends above the later block`,
            ).toBeLessThanOrEqual(b.y + 1);
          }
        }
        const said = (await shownWords(gridBlock(page, earlier.title)))
          .map((w) => w.text)
          .join("");
        expect(said, `${at}: the earlier block's title`).toContain(
          earlier.title,
        );
        expect(said, `${at}: the earlier block's time`).toMatch(
          view === "day" ? /2:00.5:00 PM/ : /2 PM/,
        );
        await shot(page, testInfo, `indented-${view}-${width}`);
      }
    }
  } finally {
    await closeContext(context);
  }
});

test("Confirm events starting under 45 minutes apart share the width equally, in start order, the longer first when they start together", async ({
  browser,
}, testInfo) => {
  const calendar = await makeCalendar();
  const alone = await timed(calendar, "08:00", "09:00");
  // Made out of the order they should stand in.
  const last = await timed(calendar, "10:30", "11:30");
  const shorter = await timed(calendar, "10:00", "11:00");
  const longer = await timed(calendar, "10:00", "12:00");
  const { context, page } = await asNewMember(browser, "Shares");
  try {
    for (const view of gridViews(page)) {
      await open(page, view, `${testMonth()}-20`);
      const full = await boxOf(page, alone.title);
      const [a, b, c] = [
        await boxOf(page, longer.title),
        await boxOf(page, shorter.title),
        await boxOf(page, last.title),
      ];
      near(a.x, full.x, `${view}: the first block's left edge`);
      near(
        c.x + c.width,
        full.x + full.width,
        `${view}: the last block's right edge`,
      );
      near(b.width, a.width, `${view}: equal shares`, 1.5);
      near(c.width, a.width, `${view}: equal shares`, 1.5);
      near(b.x - (a.x + a.width), 2, `${view}: longer, then shorter`, 1.5);
      near(c.x - (b.x + b.width), 2, `${view}: the later start last`, 1.5);
      await shot(page, testInfo, `shared-${view}`);
    }
  } finally {
    await closeContext(context);
  }
});

test("Confirm a later event that overlaps only one long event isn't narrowed by a crowd earlier in the day", async ({
  browser,
}, testInfo) => {
  const calendar = await makeCalendar();
  const alone = await timed(calendar, "07:00", "08:00");
  const long = await timed(calendar, "09:00", "18:00");
  for (let i = 0; i < 4; i++) await timed(calendar, "10:00", "11:00");
  const later = await timed(calendar, "15:00", "16:00");
  const { context, page } = await asNewMember(browser, "Afternoon");
  try {
    for (const view of gridViews(page)) {
      await open(page, view, `${testMonth()}-20`);
      const full = await boxOf(page, alone.title);
      const a = await boxOf(page, long.title);
      const b = await boxOf(page, later.title);
      near(a.width, full.width, `${view}: the long block's width`);
      near(b.x - a.x, 24, `${view}: the later block's indent`);
      near(
        b.x + b.width,
        full.x + full.width,
        `${view}: the later block's right edge`,
      );
      await shot(page, testInfo, `after-a-crowd-${view}`);
    }
  } finally {
    await closeContext(context);
  }
});

test("Confirm an event ending at midnight reaches the bottom of the day", async ({
  browser,
}, testInfo) => {
  const calendar = await makeCalendar();
  const morning = await timed(calendar, "09:00", "10:00");
  const night = await timed(calendar, "22:00", "24:00");
  const { context, page } = await asNewMember(browser, "Midnight");
  try {
    for (const view of gridViews(page)) {
      await open(page, view, `${testMonth()}-20`);
      await boxOf(page, night.title);
      await gridBlock(page, night.title).scrollIntoViewIfNeeded();
      const a = await boxOf(page, morning.title);
      const b = await boxOf(page, night.title);
      // Hours are 48px, so midnight is 15 of them below 9 AM.
      near(b.y + b.height, a.y + 15 * 48, `${view}: the block's bottom`, 3);
      near(b.height, 2 * 48, `${view}: two hours tall`, 4);
      await shot(page, testInfo, `midnight-${view}`);
    }
  } finally {
    await closeContext(context);
  }
});

/**
 * A Week day header's name: the words it shows ("Thu 18"), then what it does.
 * Exact, so it takes no other day's. The words are a box of their own, so
 * the browser reads a space before the comma.
 */
const weekHeaderName = (day: number) =>
  new RegExp(
    `^${dayLabel(testMonth(), day).slice(0, 3)} ${day} ?, open in Day view$`,
  );

/** A phone's own width; on a larger screen, a desktop and then a tablet. */
const gridWidths = (page: Page) =>
  isPhone(page) ? [page.viewportSize()!.width] : [1280, 900];

/** What the page itself scrolls sideways by, which should be nothing. */
const pageSideways = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

async function crowdOf(
  calendar: Awaited<ReturnType<typeof makeCalendar>>,
  count: number,
  day = 20,
) {
  const crowd = `Crowd ${tag()}`;
  for (let i = 1; i <= count; i++) {
    const title = `${crowd} ${String(i).padStart(2, "0")}`;
    await timed(calendar, "10:00", "11:00", title, day);
  }
  return crowd;
}

for (const count of [4, 8, 30]) {
  test(`Confirm ${count} events at the same hour are all there in Day and Week, each wide enough to press, on a page that passes the accessibility check`, async ({
    browser,
  }, testInfo) => {
    test.slow();
    const calendar = await makeCalendar();
    const crowd = await crowdOf(calendar, count);
    const { context, page } = await asNewMember(browser, "Crowd");
    try {
      for (const width of gridWidths(page)) {
        await page.setViewportSize({
          width,
          height: page.viewportSize()!.height,
        });
        for (const view of gridViews(page)) {
          const at = `${view} at ${width}px`;
          await open(page, view, `${testMonth()}-20`);
          const blocks = gridBlock(page, crowd);
          await expect(blocks, `${at}: every event`).toHaveCount(count);
          await expect(
            main(page).getByText(/^(\+\s*)?\d+ more$/),
            `${at}: nothing is folded away`,
          ).toHaveCount(0);
          const least = view === "week" ? 24 : 36;
          for (const each of await blocks.all()) {
            const box = (await each.boundingBox())!;
            expect(box.width, `${at}: an event's width`).toBeGreaterThanOrEqual(
              least - 0.5,
            );
            // Four or more overfill a day of the week, and thirty a day on
            // its own, so there each gets the least and no more.
            if (view === "week" || count === 30) {
              expect(
                box.width,
                `${at}: the day takes only what it needs`,
              ).toBeLessThanOrEqual(least + 1.5);
            }
          }
          if (view === "week") {
            const headers = main(page).getByRole("button", {
              name: /, open in Day view$/,
            });
            await expect(headers).toHaveCount(7);
            const crowded = main(page).getByRole("button", {
              name: weekHeaderName(20),
            });
            const need = (await crowded.boundingBox())!.width;
            // Each event and the 2px after it, 2px before, and the day's line.
            near(need, count * 26 + 3, `${at}: the crowded day's width`);
            const others: number[] = [];
            for (const header of await headers.all()) {
              const box = (await header.boundingBox())!;
              if (Math.abs(box.width - need) > 1.5) others.push(box.width);
            }
            expect(others, `${at}: the other days`).toHaveLength(6);
            expect(
              Math.max(...others) - Math.min(...others),
              `${at}: the other days are equal`,
            ).toBeLessThanOrEqual(1.5);
            expect(
              Math.min(...others),
              `${at}: the other days' least width`,
            ).toBeGreaterThanOrEqual(62.5);
          } else {
            const one = blocks.first();
            const words = (await shownWords(one)).map((w) => w.text).join("");
            expect(words, `${at}: the title shows`).toContain("Crowd");
            if ((await one.boundingBox())!.width < 64) {
              expect(words, `${at}: only the title`).not.toMatch(/\d:\d\d|AM/);
            } else {
              expect(words, `${at}: the time shows too`).toMatch(/10:00/);
            }
            await expect(one).toHaveAccessibleName(/10:00.+11:00/);
          }
          expect(await pageSideways(page), `${at}: the page stays put`).toBe(0);
          await shot(page, testInfo, `${count}-at-once-${view}-${width}`);
          // This page was signed in by the test, so nothing else checks it.
          await checkAccessibility(page);
        }
      }
    } finally {
      await closeContext(context);
    }
  });
}

/** A Thursday of the test's month, late enough that no clock change is near. */
function thursday() {
  for (let day = 15; ; day++) {
    if (new Date(`${testMonth()}-${day}T12:00:00Z`).getUTCDay() === 4) {
      return day;
    }
  }
}

/** A crowded Thursday with an all-day event too, and how its grid is asked for. */
async function crowdedThursday() {
  const calendar = await makeCalendar();
  const day = thursday();
  const crowd = await crowdOf(calendar, 30, day);
  const allDay = await makeCalendarEvent({
    calendar,
    title: `Retreat ${tag()}`,
    allDay: true,
    starts: `${testMonth()}-${day}T00:00`,
    ends: `${testMonth()}-${day}T00:00`,
  });
  return { day, crowd, allDay, date: `${testMonth()}-${day}` };
}

test("Confirm a day too crowded for the screen opens at its start and scrolls sideways inside its box, the hours staying left and the headers and all-day row moving with it", async ({
  browser,
}, testInfo) => {
  test.slow();
  const { day, crowd, allDay, date } = await crowdedThursday();
  const { context, page } = await asNewMember(browser, "Sideways");
  try {
    for (const view of gridViews(page)) {
      await open(page, view, date);
      const blocks = gridBlock(page, crowd);
      await expect(blocks).toHaveCount(30);
      await expectAtDayStart(page, blocks, `${view}: opens on the day`);
      const block = await leftmost(blocks);
      const across = await scrollerOf(block, "x");
      const down = await scrollerOf(block, "y");
      expect(across, `${view}: the grid scrolls sideways`).not.toBeNull();
      expect(down, `${view}: the hours scroll`).not.toBeNull();
      expect(await pageSideways(page), `${view}: the page doesn't`).toBe(0);

      // Phones have no header row in Day.
      const header =
        view === "week"
          ? main(page).getByRole("button", {
              name: weekHeaderName(day),
            })
          : null;
      const entry = gridBlock(page, allDay.title);
      const hour = hourLabel(page);
      const where = async () => ({
        block: (await block.boundingBox())!,
        entry: (await entry.boundingBox())!,
        header: header ? (await header.boundingBox())! : null,
        hour: (await hour.boundingBox())!,
      });

      const before = await where();
      await down!.evaluate((el) => (el.scrollTop += 100));
      await expect
        .poll(async () => Math.round((await where()).block.y))
        .toBe(Math.round(before.block.y - 100));
      const lower = await where();
      near(lower.entry.y, before.entry.y, `${view}: the all-day row stays`);
      if (lower.header) {
        near(lower.header.y, before.header!.y, `${view}: the header stays`);
      }

      await across!.evaluate((el) => (el.scrollLeft += 200));
      await expect
        .poll(async () => Math.round((await where()).block.x))
        .toBe(Math.round(lower.block.x - 200));
      // The headers and all-day row may follow a moment after.
      await expect
        .poll(async () => Math.round((await where()).entry.x))
        .toBe(Math.round(lower.entry.x - 200));
      const along = await where();
      near(along.hour.x, lower.hour.x, `${view}: the hours stay at the left`);
      const covered = await hour.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const hit = document.elementFromPoint(
          box.x + box.width / 2,
          box.y + box.height / 2,
        );
        return !(hit && (el.contains(hit) || hit.contains(el)));
      });
      expect(covered, `${view}: the hours are over the events`).toBe(false);
      if (header) {
        near(
          along.header!.x,
          lower.header!.x - 200,
          `${view}: the header moves with its day`,
        );
        const right = await across!.evaluate(
          (el) => el.getBoundingClientRect().right,
        );
        const from = await hoursRight(page);
        const words = await shownWords(header);
        expect(words.length).toBeGreaterThan(0);
        for (const word of words) {
          expect(word.left, `${view}: "${word.text}" in view`).toBeGreaterThan(
            from - 1,
          );
          expect(word.right, `${view}: "${word.text}" in view`).toBeLessThan(
            right + 1,
          );
        }
      }
      await shot(page, testInfo, `scrolled-${view}`);

      const press = (name: string) =>
        clickReady(page.getByRole("button", { name, exact: true }));
      await press("Next");
      await expect(page).not.toHaveURL(new RegExp(`date=${date}`));
      await press("Previous");
      if (view === "day") {
        await expect(page).toHaveURL(new RegExp(`date=${date}`));
        await expectAtDayStart(page, blocks, "day: Previous goes back to it");
      } else {
        // Week moves to a week's Sunday, and the grid opens at its start. The
        // crowded day is a Thursday.
        const sunday = day - 4;
        await expect(page).toHaveURL(
          new RegExp(`date=${testMonth()}-${sunday}`),
        );
        const first = main(page).getByRole("button", {
          name: weekHeaderName(sunday),
        });
        await expect
          .poll(
            async () => {
              const from =
                (await first.boundingBox())!.x - (await hoursRight(page));
              return from > -2 && from <= 18 ? "at the start" : `${from}px off`;
            },
            { message: "week: opens at the Sunday" },
          )
          .toBe("at the start");
      }
    }
  } finally {
    await closeContext(context);
  }
});

test("Confirm in a day too crowded for the screen, an event reached by keyboard is clear of the hours and headers", async ({
  browser,
}, testInfo) => {
  test.slow();
  const { crowd, allDay, date } = await crowdedThursday();
  const { context, page } = await asNewMember(browser, "Tabbing");
  try {
    for (const view of gridViews(page)) {
      await open(page, view, date);
      const blocks = gridBlock(page, crowd);
      await expect(blocks).toHaveCount(30);
      await expectAtDayStart(page, blocks, `${view}: opens on the day`);
      const all = await blocks.all();
      const xs = await Promise.all(
        all.map(async (b) => (await b.boundingBox())!.x),
      );
      // The first event, scrolled off past the hours; then the last, off to the
      // right. Both above the hours in view.
      for (const [x, away] of [
        [Math.min(...xs), "end"],
        [Math.max(...xs), "start"],
      ] as const) {
        const target = all[xs.indexOf(x)]!;
        const across = (await scrollerOf(target, "x"))!;
        const down = (await scrollerOf(target, "y"))!;
        await target.focus();
        await page.keyboard.press("Shift+Tab");
        await across.evaluate(
          (el, away) => (el.scrollLeft = away === "end" ? el.scrollWidth : 0),
          away,
        );
        await down.evaluate((el) => (el.scrollTop = el.scrollHeight));
        await page.keyboard.press("Tab");
        await expect(target).toBeFocused();
        await expect
          .poll(
            async () => {
              const box = (await target.boundingBox())!;
              const above = (await gridBlock(
                page,
                allDay.title,
              ).boundingBox())!;
              const edge = await down.evaluate((el) => {
                const r = el.getBoundingClientRect();
                return { right: r.right, bottom: r.bottom };
              });
              const hidden = [];
              if (box.x < (await hoursRight(page)) - 0.5) hidden.push("left");
              if (box.y < above.y + above.height - 0.5) hidden.push("top");
              if (box.x + box.width > edge.right + 0.5) hidden.push("right");
              if (box.y + box.height > edge.bottom + 0.5) hidden.push("bottom");
              return hidden;
            },
            { message: `${view}: nothing covers the focused event` },
          )
          .toEqual([]);
      }
      await shot(page, testInfo, `keyboard-${view}`);
    }
  } finally {
    await closeContext(context);
  }
});

// ---- swiping on a phone --------------------------------------------------------
// Real touches, sent to Chromium, so a tap, a scroll and a swipe are told apart
// the way they are under a finger.

type Point = { x: number; y: number };

async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  let at: Point = { x: 0, y: 0 };
  const send = (type: "touchStart" | "touchMove" | "touchEnd") =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [at],
    });
  const down = async (point: Point) => {
    at = point;
    await send("touchStart");
  };
  /** Moves to this far from here, in a few steps. */
  const move = async (dx: number, dy: number, steps = 3) => {
    const from = at;
    for (let i = 1; i <= steps; i++) {
      at = { x: from.x + (dx * i) / steps, y: from.y + (dy * i) / steps };
      await send("touchMove");
    }
  };
  const up = () => send("touchEnd");
  return {
    down,
    move,
    up,
    /** A quick swipe, let go while still moving. */
    flick: async (from: Point, dx: number, dy: number) => {
      await down(from);
      await move(dx, dy);
      await up();
    },
    /** A drag that stops and holds before letting go, so only how far counts. */
    drag: async (from: Point, dx: number, dy: number) => {
      await down(from);
      await move(dx, dy);
      await page.waitForTimeout(300);
      await up();
    },
    tap: async (point: Point) => {
      await down(point);
      await up();
    },
  };
}

/** Where each of these shows on the screen, leaving out what's clipped away. */
const seen = (target: Locator) =>
  target.evaluateAll((found) =>
    found.flatMap((el) => {
      if (!el.checkVisibility({ visibilityProperty: true })) return [];
      const own = el.getBoundingClientRect();
      let left = Math.max(own.left, 0);
      let right = Math.min(own.right, window.innerWidth);
      let top = Math.max(own.top, 0);
      let bottom = Math.min(own.bottom, window.innerHeight);
      for (let box = el.parentElement; box; box = box.parentElement) {
        const style = getComputedStyle(box);
        if (style.overflowX === "visible" && style.overflowY === "visible") {
          continue;
        }
        const clip = box.getBoundingClientRect();
        left = Math.max(left, clip.left);
        right = Math.min(right, clip.right);
        top = Math.max(top, clip.top);
        bottom = Math.min(bottom, clip.bottom);
      }
      if (right - left <= 1 || bottom - top <= 1) return [];
      return [
        {
          x: own.x,
          y: own.y,
          width: own.width,
          height: own.height,
          // The words for screen readers, where an element has its own.
          name:
            el.getAttribute("aria-label") ??
            el.querySelector(":scope > .sr-only")?.textContent ??
            el.textContent ??
            "",
        },
      ];
    }),
  );

/** Where the words are once they're on the screen, and NaN while they aren't. */
const placeOf = async (page: Page, words: string) => {
  const [first] = await seen(main(page).getByText(words));
  return { x: first?.x ?? NaN, y: first?.y ?? NaN };
};

/**
 * Where the words rest on a page that has just opened: read once they're on
 * the screen and two reads in a row agree, because the page draws its events
 * and scrolls its hours a moment after it opens.
 */
async function restingPlaceOf(page: Page, words: string) {
  let last = { x: NaN, y: NaN };
  await expect
    .poll(
      async () => {
        const now = await placeOf(page, words);
        const steady = now.x === last.x && now.y === last.y;
        last = now;
        return steady;
      },
      { message: `"${words}" comes to rest on the screen` },
    )
    .toBe(true);
  return last;
}

/**
 * Where the words are, on the screen or carried off it by a drag. For words
 * that are in one day or month only.
 */
const carried = async (page: Page, words: string) =>
  (await main(page).getByText(words).first().boundingBox())!;

/** The words come to rest here, after whatever settling there is. */
async function restsAt(page: Page, words: string, at: Point) {
  await expect
    .poll(async () => {
      const now = await placeOf(page, words);
      return Math.abs(now.x - at.x) <= 2 && Math.abs(now.y - at.y) <= 2;
    })
    .toBe(true);
}

/** The dates of the test's month and on, as the address and the screen say them. */
const isoOf = (day: number) => {
  const [year, month] = testMonth().split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, day)).toISOString().slice(0, 10);
};
const labelOf = (day: number) => {
  const iso = isoOf(day);
  return dayLabel(iso.slice(0, 7), Number(iso.slice(8)));
};
const monthTitle = (month: string) =>
  new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
const nextMonth = () => {
  const [year, month] = testMonth().split("-").map(Number);
  return new Date(Date.UTC(year!, month!, 15)).toISOString().slice(0, 7);
};

/**
 * A button's own words for screen readers, on the screen or waiting off it.
 * Its name can't be asked for off screen, where what's hidden from screen
 * readers counts into it too.
 */
const spoken = (page: Page, words: RegExp) =>
  page.locator("button > .sr-only").filter({ hasText: words });

/** The week strip's days on the screen, by name, left to right. */
const stripDays = async (page: Page) =>
  (
    await seen(
      spoken(
        page,
        /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat), [A-Z][a-z]{2} \d{1,2}(, no events)?$/,
      ).locator("xpath=.."),
    )
  )
    .sort((a, b) => a.x - b.x)
    .map((day) => day.name);

const stripDay = (page: Page, day: number) =>
  page.getByRole("button", {
    name: new RegExp(`^${labelOf(day)}(, no events)?$`),
  });

/** The week that starts on this Sunday, as the strip names it without events. */
const weekFrom = (sunday: number) =>
  Array.from({ length: 7 }, (_, i) => labelOf(sunday + i));
const shownWeek = async (page: Page) =>
  (await stripDays(page)).map((name) => name.replace(", no events", ""));

async function onDay(page: Page, day: number) {
  await expect(period(page)).toHaveText(labelOf(day));
  await expect(page).toHaveURL(new RegExp(`date=${isoOf(day)}`));
}

/** Opens the view and waits until the page answers touches. */
async function openToTouch(page: Page, view: string, date: string) {
  await open(page, view, date);
  const next = page.getByRole("button", { name: "Next", exact: true });
  await expect
    .poll(() =>
      next.evaluate((el) =>
        Object.keys(el).some((key) => key.startsWith("__reactProps$")),
      ),
    )
    .toBe(true);
}

/** Where a finger starts on Day's hours: toward one side, well below the strip. */
const RIGHT: Point = { x: 300, y: 560 };
const LEFT: Point = { x: 90, y: 560 };

test.describe("Swiping on a phone", () => {
  test.beforeEach(() => {
    test.skip(!onPhone(), "Only phones swipe");
  });

  test("Confirm a swipe on Day's hours moves one day each way and the hours keep their place, and past Saturday the week strip moves on", async ({
    browser,
  }, testInfo) => {
    const calendar = await makeCalendar();
    const saturday = thursday() + 2;
    const here = await timed(calendar, "10:00", "11:00", undefined, saturday);
    const after = await timed(
      calendar,
      "10:00",
      "11:00",
      undefined,
      saturday + 1,
    );
    const { context, page } = await asNewMember(browser, "Days");
    try {
      await openToTouch(page, "day", isoOf(saturday));
      await onDay(page, saturday);
      await expect.poll(() => shownWeek(page)).toEqual(weekFrom(saturday - 6));
      const touch = await finger(page);
      const hour = main(page).getByText("9 AM", { exact: true });
      const opened = (await seen(hour))[0]!.y;
      await touch.drag(RIGHT, 0, -60);
      await expect
        .poll(async () => (await seen(hour))[0]?.y)
        .toBeLessThan(opened - 20);
      // The scroll coasts a moment.
      await page.waitForTimeout(500);
      const scrolled = (await seen(hour))[0]!.y;
      const place = await placeOf(page, here.title);

      await touch.flick(RIGHT, -170, 0);
      await onDay(page, saturday + 1);
      await expect.poll(() => shownWeek(page)).toEqual(weekFrom(saturday + 1));
      await restsAt(page, after.title, place);
      await expect
        .poll(async () => (await seen(hour))[0]?.y)
        .toBeCloseTo(scrolled, -0.5);
      await shot(page, testInfo, "next-day");

      await touch.flick(LEFT, 170, 0);
      await onDay(page, saturday);
      await expect.poll(() => shownWeek(page)).toEqual(weekFrom(saturday - 6));
      await restsAt(page, here.title, place);
    } finally {
      await closeContext(context);
    }
  });

  test("Confirm a swipe on the week strip moves one week and keeps the weekday", async ({
    browser,
  }) => {
    const calendar = await makeCalendar();
    const day = thursday();
    const later = await timed(calendar, "10:00", "11:00", undefined, day + 7);
    const { context, page } = await asNewMember(browser, "Weeks");
    try {
      await openToTouch(page, "day", isoOf(day));
      const touch = await finger(page);
      const box = (await stripDay(page, day).boundingBox())!;
      const y = box.y + box.height / 2;

      await touch.flick({ x: 300, y }, -170, 0);
      await onDay(page, day + 7);
      await expect.poll(() => shownWeek(page)).toEqual(weekFrom(day + 3));
      await expect(stripDay(page, day + 7)).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      // The hours came along.
      await expect
        .poll(async () => (await placeOf(page, later.title)).x)
        .toBeLessThan(100);

      await touch.flick({ x: 90, y }, 170, 0);
      await onDay(page, day);
      await expect.poll(() => shownWeek(page)).toEqual(weekFrom(day - 4));
    } finally {
      await closeContext(context);
    }
  });

  test("Confirm in Month a swipe up shows the next month and down the one before, and a sideways swipe does nothing", async ({
    browser,
  }, testInfo) => {
    const calendar = await makeCalendar();
    const here = await timed(calendar, "10:00", "11:00", undefined, 12);
    const { context, page } = await asNewMember(browser, "Months");
    try {
      await openToTouch(page, "month", isoOf(1));
      const month = testMonth();
      await expect(period(page)).toHaveText(monthTitle(month));
      const touch = await finger(page);
      const weekday = main(page).getByText("Sun", { exact: true });
      const weekdays = (await seen(weekday))[0]!.y;
      const place = await restingPlaceOf(page, here.title);

      await touch.flick({ x: 195, y: 650 }, 0, -200);
      await expect(period(page)).toHaveText(monthTitle(nextMonth()));
      await expect(page).toHaveURL(new RegExp(`date=${nextMonth()}-`));
      expect((await seen(weekday))[0]!.y, "the weekdays stay put").toBeCloseTo(
        weekdays,
        0,
      );
      await shot(page, testInfo, "next-month");

      await touch.flick({ x: 195, y: 400 }, 0, 200);
      await expect(period(page)).toHaveText(monthTitle(month));
      await restsAt(page, here.title, place);

      // The address catches up with the month on screen a moment after it.
      await expect(page).toHaveURL(new RegExp(`date=${month}-`));
      const url = page.url();
      await touch.down({ x: 320, y: 500 });
      await touch.move(-150, 0);
      await restsAt(page, here.title, place);
      await touch.move(-100, 0);
      await touch.up();
      await touch.flick({ x: 70, y: 500 }, 200, 0);
      await page.waitForTimeout(500);
      await restsAt(page, here.title, place);
      await expect(period(page)).toHaveText(monthTitle(month));
      expect(page.url()).toBe(url);
    } finally {
      await closeContext(context);
    }
  });

  test("Confirm a short drag held still before letting go springs back and changes nothing, and one past half the screen moves on", async ({
    browser,
  }) => {
    const calendar = await makeCalendar();
    const day = thursday();
    const here = await timed(calendar, "10:00", "11:00", undefined, day);
    const { context, page } = await asNewMember(browser, "Springs");
    try {
      await openToTouch(page, "day", isoOf(day));
      const place = await restingPlaceOf(page, here.title);
      const url = page.url();
      const touch = await finger(page);
      await touch.drag(RIGHT, -80, 0);
      await page.waitForTimeout(400);
      await restsAt(page, here.title, place);
      await onDay(page, day);
      expect(page.url()).toBe(url);

      await touch.drag({ x: 340, y: RIGHT.y }, -260, 0);
      await onDay(page, day + 1);
    } finally {
      await closeContext(context);
    }
  });

  for (const motion of ["no-preference", "reduce"] as const) {
    test(`Confirm ${motion === "reduce" ? "with reduced motion, " : ""}during a drag the day follows the finger with the next one already drawn beside it${motion === "reduce" ? ", and letting go settles at once" : ""}`, async ({
      browser,
    }, testInfo) => {
      const calendar = await makeCalendar();
      const day = thursday();
      const here = await timed(calendar, "10:00", "11:00", undefined, day);
      const next = await timed(calendar, "10:00", "11:00", undefined, day + 1);
      const { context, page } = await asNewMember(browser, "Follows");
      try {
        await page.emulateMedia({ reducedMotion: motion });
        await openToTouch(page, "day", isoOf(day));
        const place = await restingPlaceOf(page, here.title);
        const touch = await finger(page);
        await touch.down({ x: 340, y: RIGHT.y });
        await touch.move(-100, 0);
        const first = await carried(page, here.title);
        await touch.move(-60, 0);
        await expect
          .poll(async () => (await carried(page, here.title)).x - first.x)
          .toBeCloseTo(-60, -0.5);
        const moved = await carried(page, here.title);
        expect(moved.y, "it moves only sideways").toBeCloseTo(place.y, 0);
        // The next day is beside it, a day's width along: the screen's, less
        // the hours if they stay put.
        const width = page.viewportSize()!.width;
        const apart = async () => (await placeOf(page, next.title)).x - moved.x;
        await expect.poll(apart).toBeGreaterThan(width - 90);
        expect(await apart()).toBeLessThanOrEqual(width + 2);
        await expect(period(page)).toHaveText(labelOf(day));
        await shot(page, testInfo, `dragging-${motion}`);

        await page.waitForTimeout(300);
        await touch.up();
        if (motion === "reduce") {
          // A few frames, far less than the 200ms springing back takes.
          await page.evaluate(async () => {
            for (let i = 0; i < 4; i++)
              await new Promise((frame) => requestAnimationFrame(frame));
          });
          expect((await placeOf(page, here.title)).x).toBeCloseTo(
            place.x,
            -0.5,
          );
        }
        await restsAt(page, here.title, place);
        await onDay(page, day);
      } finally {
        await closeContext(context);
      }
    });
  }

  test("Confirm during a drag in Month the weeks follow the finger with the next month already drawn below", async ({
    browser,
  }) => {
    const calendar = await makeCalendar();
    const here = await timed(calendar, "10:00", "11:00", undefined, 12);
    const month = nextMonth();
    const next = await makeCalendarEvent({
      calendar,
      // The 8th is never among the days this month's grid runs on to.
      starts: `${month}-08T10:00`,
      ends: `${month}-08T11:00`,
    });
    const { context, page } = await asNewMember(browser, "Below");
    try {
      await openToTouch(page, "month", isoOf(1));
      const place = await restingPlaceOf(page, here.title);
      const touch = await finger(page);
      await touch.down({ x: 195, y: 700 });
      await touch.move(0, -150);
      const first = await carried(page, here.title);
      await touch.move(0, -60);
      await expect
        .poll(async () => (await carried(page, here.title)).y - first.y)
        .toBeCloseTo(-60, -0.5);
      await expect
        .poll(async () => (await seen(main(page).getByText(next.title))).length)
        .toBeGreaterThan(0);
      await page.waitForTimeout(300);
      await touch.up();
      await restsAt(page, here.title, place);
      await expect(period(page)).toHaveText(monthTitle(testMonth()));
    } finally {
      await closeContext(context);
    }
  });

  test("Confirm a tap still opens an event, even with a finger that moves a little, and scrolling the hours up and down doesn't change the day", async ({
    browser,
  }) => {
    const calendar = await makeCalendar();
    const day = thursday();
    const event = await timed(calendar, "10:00", "11:00", undefined, day);
    const { context, page } = await asNewMember(browser, "Taps");
    try {
      await openToTouch(page, "day", isoOf(day));
      const touch = await finger(page);
      const hour = main(page).getByText("9 AM", { exact: true });
      const url = page.url();
      // Straight up, then up and a little to the side.
      for (const [dx, dy] of [
        [0, -150],
        [-70, -130],
      ] as const) {
        const before = (await seen(hour))[0]!.y;
        await touch.drag(RIGHT, dx, dy);
        await expect
          .poll(async () => (await seen(hour))[0]?.y ?? -Infinity)
          .toBeLessThan(before - 40);
        await page.waitForTimeout(500);
        await onDay(page, day);
        expect(page.url()).toBe(url);
        await touch.drag({ x: 200, y: 400 }, 0, -dy);
        await page.waitForTimeout(500);
      }

      for (const slip of [0, 6]) {
        await openToTouch(page, "day", isoOf(day));
        const box = (await gridBlock(page, event.title).boundingBox())!;
        const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        await touch.down(middle);
        if (slip) await touch.move(slip, 0, 1);
        await touch.up();
        await expect(page).toHaveURL(new RegExp(`/events/${event.id}$`));
      }
    } finally {
      await closeContext(context);
    }
  });

  test("Confirm tapping an all-day event in Day opens its page", async ({
    browser,
  }) => {
    const calendar = await makeCalendar();
    const day = thursday();
    const event = await makeCalendarEvent({
      calendar,
      allDay: true,
      starts: `${isoOf(day)}T00:00`,
      ends: `${isoOf(day)}T00:00`,
    });
    const { context, page } = await asNewMember(browser, "Allday");
    try {
      await openToTouch(page, "day", isoOf(day));
      const box = (await gridBlock(page, event.title).boundingBox())!;
      const touch = await finger(page);
      await touch.tap({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      await expect(page).toHaveURL(new RegExp(`/events/${event.id}$`));
    } finally {
      await closeContext(context);
    }
  });

  test("Confirm a touch that starts within 24px of either side of the screen is left alone", async ({
    browser,
  }) => {
    const calendar = await makeCalendar();
    const day = thursday();
    const here = await timed(calendar, "10:00", "11:00", undefined, day);
    const { context, page } = await asNewMember(browser, "Edges");
    try {
      await openToTouch(page, "day", isoOf(day));
      const place = await restingPlaceOf(page, here.title);
      const url = page.url();
      const width = page.viewportSize()!.width;
      const touch = await finger(page);
      for (const [x, dx] of [
        [12, 250],
        [width - 12, -250],
      ] as const) {
        await touch.down({ x, y: RIGHT.y });
        await touch.move(dx, 0);
        expect(await placeOf(page, here.title)).toEqual(place);
        await touch.up();
        await page.waitForTimeout(500);
        await onDay(page, day);
        expect(page.url()).toBe(url);
      }
      // Just inside, the same swipe counts.
      await touch.flick({ x: 40, y: RIGHT.y }, 170, 0);
      await onDay(page, day - 1);
    } finally {
      await closeContext(context);
    }
  });

  test("Confirm a crowded day scrolls first, and only a swipe that starts at its end changes the day", async ({
    browser,
  }) => {
    test.slow();
    const calendar = await makeCalendar();
    const day = thursday();
    const crowd = await crowdOf(calendar, 30, day);
    const { context, page } = await asNewMember(browser, "Swiper");
    try {
      await openToTouch(page, "day", isoOf(day));
      const blocks = gridBlock(page, crowd);
      await expect(blocks).toHaveCount(30);
      const across = (await scrollerOf(await leftmost(blocks), "x"))!;
      const scrolled = () => across.evaluate((el) => el.scrollLeft);
      const touch = await finger(page);

      expect(await scrolled()).toBe(0);
      await touch.flick(RIGHT, -170, 0);
      await expect.poll(scrolled).toBeGreaterThan(100);
      await page.waitForTimeout(800);
      await onDay(page, day);

      // A swipe that reaches the end on its way stays on the day.
      await across.evaluate(
        (el) => (el.scrollLeft = el.scrollWidth - el.clientWidth - 40),
      );
      await touch.flick(RIGHT, -170, 0);
      await page.waitForTimeout(800);
      await onDay(page, day);

      await across.evaluate((el) => (el.scrollLeft = el.scrollWidth));
      await touch.flick(RIGHT, -170, 0);
      await onDay(page, day + 1);

      // At its start, a swipe back goes to the day before.
      await openToTouch(page, "day", isoOf(day));
      await expect(blocks).toHaveCount(30);
      await touch.flick(LEFT, 170, 0);
      await onDay(page, day - 1);
    } finally {
      await closeContext(context);
    }
  });

  test("Confirm the week strip marks every day with something on, not only the chosen one", async ({
    browser,
  }, testInfo) => {
    const calendar = await makeCalendar();
    const day = thursday();
    const busy = [day - 2, day, day + 1, day + 7];
    for (const d of busy) {
      await timed(calendar, "10:00", "11:00", undefined, d);
    }
    const { context, page } = await asNewMember(browser, "Marks");
    /** Each day of the week from this Sunday: named, and dotted, as it should be. */
    const marked = async (sunday: number) => {
      for (let d = sunday; d < sunday + 7; d++) {
        const on = busy.includes(d);
        await expect(stripDay(page, d)).toHaveAccessibleName(
          on ? labelOf(d) : `${labelOf(d)}, no events`,
        );
        await expect
          .poll(
            () =>
              stripDay(page, d).evaluate((el) =>
                [...el.querySelectorAll("*")].some((part) => {
                  const box = part.getBoundingClientRect();
                  return (
                    box.width === 4 &&
                    box.height === 4 &&
                    part.checkVisibility({ visibilityProperty: true }) &&
                    getComputedStyle(part).backgroundColor !==
                      "rgba(0, 0, 0, 0)"
                  );
                }),
              ),
            { message: `${labelOf(d)}: a dot` },
          )
          .toBe(on);
      }
    };
    try {
      await openToTouch(page, "day", isoOf(day));
      await marked(day - 4);
      await shot(page, testInfo, "week-marks");
      const box = (await stripDay(page, day).boundingBox())!;
      const touch = await finger(page);
      await touch.flick({ x: 300, y: box.y + box.height / 2 }, -170, 0);
      await onDay(page, day + 7);
      await marked(day + 3);
    } finally {
      await closeContext(context);
    }
  });

  for (const view of ["day", "month"] as const) {
    test(`Confirm the announcement banner folds away at the first ${view === "day" ? "scroll of Day's hours" : "swipe in Month"}, stays folded on Events, and is back on the next page`, async ({
      browser,
    }, testInfo) => {
      const poster = await makePoster();
      const { type, readers } = await makeAudience("Folders");
      const words = `Folding words ${tag()}`;
      await seed(poster, {
        text: `Folding news ${tag()}`,
        audience: toAccountTypes(type),
        ...bannerFor(words, "warning"),
      });
      const { context, page } = await visit(browser, readers[0]!.email, "/");
      const banner = async () => (await seen(page.getByText(words))).length;
      try {
        await openToTouch(page, view, isoOf(12));
        await expect(bannerOf(page, words)).toBeVisible();
        const top = async () => (await period(page).boundingBox())!.y;
        const unfolded = await top();
        const touch = await finger(page);
        if (view === "day") {
          await touch.drag(RIGHT, 0, -150);
        } else {
          await touch.flick({ x: 195, y: 650 }, 0, -200);
          await expect(period(page)).toHaveText(monthTitle(nextMonth()));
        }
        await expect.poll(banner).toBe(0);
        await expect
          .poll(top, "the calendar takes its room")
          .toBeLessThan(unfolded - 20);
        await shot(page, testInfo, `banner-folded-${view}`);

        // Still on Events, by another view.
        await chooseView(page, view === "day" ? "Month" : "Day");
        await expect(page).toHaveURL(
          new RegExp(`view=${view === "day" ? "month" : "day"}`),
        );
        expect(await banner()).toBe(0);

        await clickMenu(page, "Home");
        await expect(page).toHaveURL(/\/$/);
        await expect.poll(banner).toBe(1);
        await clickMenu(page, "Events");
        await expect(page).toHaveURL(/\/events/);
        await expect(period(page)).toBeVisible();
        await expect.poll(banner).toBe(1);
      } finally {
        await closeContext(context);
      }
    });
  }

  test("Confirm a phone's Month day with more events than fit shows as many as fit, then how many more", async ({
    browser,
  }, testInfo) => {
    test.slow();
    const calendar = await makeCalendar();
    const full = `Full ${tag()}`;
    for (let i = 1; i <= 9; i++) {
      await timed(calendar, "10:00", "11:00", `${full} ${i}`, 12);
    }
    const two = `Two ${tag()}`;
    for (let i = 1; i <= 2; i++) {
      await timed(calendar, "10:00", "11:00", `${two} ${i}`, 13);
    }
    const { context, page } = await asNewMember(browser, "Cells");
    const cell = (day: number, count: number) =>
      main(page).getByRole("button", {
        name: new RegExp(
          `^${labelOf(day)}, ${count} events, open in Day view$`,
        ),
      });
    try {
      // A tall phone, then a short one.
      for (const size of [
        { width: 390, height: 844 },
        { width: 375, height: 667 },
      ]) {
        await page.setViewportSize(size);
        await open(page, "month", isoOf(1));
        await expect(cell(12, 9)).toBeVisible();
        const titles = await seen(cell(12, 9).getByText(full));
        const more = await seen(cell(12, 9).getByText(/^\+\d+$/));
        const at = `${size.height}px tall`;
        expect(titles.length, `${at}: titles`).toBeGreaterThanOrEqual(1);
        expect(more, `${at}: how many more`).toHaveLength(1);
        expect(titles.length + Number(more[0]!.name.slice(1)), at).toBe(9);
        const box = (await cell(12, 9).boundingBox())!;
        for (const line of [...titles, ...more]) {
          expect(
            line.y + line.height,
            `${at}: inside the day`,
          ).toBeLessThanOrEqual(box.y + box.height + 0.5);
        }
        expect(more[0]!.y, `${at}: the count is last`).toBeGreaterThan(
          Math.max(...titles.map((t) => t.y)),
        );
        // No room is left for another 15px line.
        expect(
          box.y + box.height - (more[0]!.y + more[0]!.height),
          `${at}: as many as fit`,
        ).toBeLessThan(16);
        await expect
          .poll(async () => (await seen(cell(13, 2).getByText(two))).length)
          .toBe(2);
        await expect(cell(13, 2).getByText(/^\+\d+$/)).toHaveCount(0);
        await shot(page, testInfo, `month-cells-${size.height}`);
      }
    } finally {
      await closeContext(context);
    }
  });

  /**
   * The loading shapes inside a day: filled boxes with no words, thicker than
   * the grid's lines.
   */
  const loadingShapes = (day: Locator) =>
    day.evaluate((el) =>
      [...el.querySelectorAll("*")].flatMap((part) => {
        const box = part.getBoundingClientRect();
        const shape =
          !part.textContent?.trim() &&
          box.width >= 10 &&
          box.height >= 4 &&
          part.checkVisibility({ visibilityProperty: true }) &&
          getComputedStyle(part).backgroundColor !== "rgba(0, 0, 0, 0)";
        return shape
          ? [{ x: box.x, y: box.y, width: box.width, height: box.height }]
          : [];
      }),
    );

  /** What's marked as loading in the view on the screen, not one off it. */
  const busy = (page: Page) =>
    main(page).locator(
      'xpath=.//*[@aria-busy="true"][not(ancestor-or-self::*[@inert])]',
    );

  test("Confirm a month swiped to before it has loaded shows as loading, never as empty, until its events arrive", async ({
    browser,
  }, testInfo) => {
    const calendar = await makeCalendar();
    const first = nextMonth();
    const second = new Date(`${first}-15T12:00:00Z`);
    second.setUTCMonth(second.getUTCMonth() + 1);
    const month = second.toISOString().slice(0, 7);
    const event = await makeCalendarEvent({
      calendar,
      starts: `${month}-20T10:00`,
      ends: `${month}-20T11:00`,
    });
    // The service worker would ask for the page itself, past the hold.
    const { context, page } = await asNewMember(browser, "Waiting", {
      serviceWorkers: "block",
    });
    try {
      await openToTouch(page, "month", isoOf(1));
      const load = await holdPage(page, "/events");
      const touch = await finger(page);
      await touch.flick({ x: 195, y: 650 }, 0, -200);
      await expect(period(page)).toHaveText(monthTitle(first));
      await touch.flick({ x: 195, y: 650 }, 0, -200);
      await expect(period(page)).toHaveText(monthTitle(month));
      await expect.poll(load.asked).toBeGreaterThan(0);

      // Past the first week: the month before runs on into that one.
      for (const day of [15, 20, 28]) {
        const label = dayLabel(month, day);
        // No count of events at all, so never "0 events".
        const cell = main(page).getByRole("button", {
          name: `${label}, open in Day view`,
          exact: true,
        });
        await expect(cell).toBeVisible();
        const loading = cell.locator(
          'xpath=ancestor-or-self::*[@aria-busy="true"][1]',
        );
        await expect(loading, `${label}: busy`).toHaveCount(1);
        expect(await loadingShapes(loading), `${label}: one bar`).toHaveLength(
          1,
        );
      }
      for (let day = 15; day <= 28; day++) {
        await expect(
          main(page).getByRole("button", {
            name: new RegExp(`^${dayLabel(month, day)}, 0 events,`),
          }),
        ).toHaveCount(0);
      }
      await shot(page, testInfo, "month-loading");

      load.release();
      await expect(
        main(page).getByRole("button", {
          name: `${dayLabel(month, 20)}, 1 event, open in Day view`,
          exact: true,
        }),
      ).toBeVisible();
      await expect
        .poll(
          async () => (await seen(main(page).getByText(event.title))).length,
        )
        .toBeGreaterThan(0);
      await expect(busy(page)).toHaveCount(0);
    } finally {
      await closeContext(context);
    }
  });

  test("Confirm a week swiped to on the strip before it has loaded shows its day as loading, never as empty, until its events arrive", async ({
    browser,
  }, testInfo) => {
    const calendar = await makeCalendar();
    const day = thursday();
    const event = await makeCalendarEvent({
      calendar,
      starts: `${isoOf(day + 14)}T10:00`,
      ends: `${isoOf(day + 14)}T11:00`,
    });
    const { context, page } = await asNewMember(browser, "Holding", {
      serviceWorkers: "block",
    });
    try {
      await openToTouch(page, "day", isoOf(day));
      const load = await holdPage(page, "/events");
      const touch = await finger(page);
      const box = (await stripDay(page, day).boundingBox())!;
      const from = { x: 300, y: box.y + box.height / 2 };
      await touch.flick(from, -170, 0);
      await expect(period(page)).toHaveText(labelOf(day + 7));
      await expect.poll(() => shownWeek(page)).toEqual(weekFrom(day + 3));
      await touch.flick(from, -170, 0);
      await expect(period(page)).toHaveText(labelOf(day + 14));
      await expect.poll(() => shownWeek(page)).toEqual(weekFrom(day + 10));
      await expect.poll(load.asked).toBeGreaterThan(0);

      for (const name of await stripDays(page)) {
        expect(name, "the strip while loading").not.toContain("no events");
      }
      await expect(busy(page)).toHaveCount(1);
      expect(await loadingShapes(busy(page)), "two blocks").toHaveLength(2);
      await shot(page, testInfo, "day-loading");

      load.release();
      await expect
        .poll(
          async () => (await seen(main(page).getByText(event.title))).length,
        )
        .toBeGreaterThan(0);
      await expect(busy(page)).toHaveCount(0);
      // Now it's known which days have nothing on.
      await expect(stripDay(page, day + 14)).toHaveAccessibleName(
        labelOf(day + 14),
      );
      await expect(stripDay(page, day + 15)).toHaveAccessibleName(
        `${labelOf(day + 15)}, no events`,
      );
    } finally {
      await closeContext(context);
    }
  });

  test("Confirm a swipe whose start is redrawn under the finger still settles when let go, and the next touch works", async ({
    browser,
  }) => {
    const calendar = await makeCalendar();
    const day = thursday();
    const here = await timed(calendar, "10:00", "11:00", undefined, day);
    const event = await makeCalendarEvent({
      calendar,
      starts: `${isoOf(day + 14)}T10:00`,
      ends: `${isoOf(day + 14)}T11:00`,
    });
    const { context, page } = await asNewMember(browser, "Redrawn", {
      serviceWorkers: "block",
    });
    try {
      await openToTouch(page, "day", isoOf(day));
      // Where an event at this hour sits on a day that's at rest.
      const place = await restingPlaceOf(page, here.title);
      const load = await holdPage(page, "/events");
      const touch = await finger(page);
      const box = (await stripDay(page, day).boundingBox())!;
      const strip = { x: 300, y: box.y + box.height / 2 };
      await touch.flick(strip, -170, 0);
      await expect(period(page)).toHaveText(labelOf(day + 7));
      await touch.flick(strip, -170, 0);
      await expect(period(page)).toHaveText(labelOf(day + 14));
      await expect(busy(page)).toHaveCount(1);

      // The finger goes down on a loading shape, which the events then replace.
      const [shape] = await loadingShapes(busy(page));
      await touch.down({
        x: shape!.x + shape!.width / 2,
        y: shape!.y + shape!.height / 2,
      });
      await touch.move(-80, 0);
      load.release();
      await expect(busy(page)).toHaveCount(0);
      await touch.move(-20, 0);
      await page.waitForTimeout(300);
      await touch.up();

      // Held short of half the screen, so it springs back.
      await restsAt(page, event.title, place);
      await onDay(page, day + 14);
      await touch.flick(RIGHT, -170, 0);
      await onDay(page, day + 15);
    } finally {
      await closeContext(context);
    }
  });

  test("Confirm turning the phone during a swipe leaves the day in place, and a swipe works once it's upright again", async ({
    browser,
  }, testInfo) => {
    const calendar = await makeCalendar();
    const day = thursday();
    const here = await timed(calendar, "10:00", "11:00", undefined, day);
    const { context, page } = await asNewMember(browser, "Turned");
    try {
      await openToTouch(page, "day", isoOf(day));
      const upright = page.viewportSize()!;
      const place = await restingPlaceOf(page, here.title);
      const touch = await finger(page);
      await touch.down({ x: 340, y: RIGHT.y });
      await touch.move(-120, 0);
      await page.setViewportSize({ width: 900, height: upright.height });
      await touch.up();

      // Beside the hours, where an event of a day at rest starts.
      const fromHours = async () =>
        (await placeOf(page, here.title)).x - (await hoursRight(page));
      await expect.poll(fromHours).toBeGreaterThan(0);
      await expect.poll(fromHours).toBeLessThan(30);
      await onDay(page, day);
      await shot(page, testInfo, "turned");

      await page.setViewportSize(upright);
      await restsAt(page, here.title, place);
      await touch.flick(RIGHT, -170, 0);
      await onDay(page, day + 1);
    } finally {
      await closeContext(context);
    }
  });

  test("Confirm with the browser's text size at 200% a finger moving up or down scrolls a phone's Month weeks and never changes the month, while at normal size a swipe up does", async ({
    context,
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const member = await makeMember({
      lastName: `BigSwipe${tag()}`,
      signIn: true,
    });
    await signIn(context, member.email!);
    await openToTouch(page, "month", isoOf(1));
    await expect.poll(async () => (await weeksBox(page)).more).toBe(0);
    await (await finger(page)).flick({ x: 195, y: 650 }, 0, -200);
    await expect(period(page)).toHaveText(monthTitle(nextMonth()));

    const large = await largeTextBrowser("browser", {
      ...devices["Pixel 7"],
      viewport: { width: 390, height: 844 },
    });
    try {
      await signIn(large.context, member.email!);
      const on = await large.context.newPage();
      await openToTouch(on, "month", isoOf(1));
      await enlarge(on, "browser");
      const weeks = on.getByRole("grid").getByRole("rowgroup");
      // The weeks become a Tab stop once the page knows they scroll, which is
      // when it leaves a finger on them to scroll.
      await expect(weeks).toHaveAttribute("tabindex", "0");
      const box = await weeksBox(on);
      expect(box.more, "the weeks don't all fit").toBeGreaterThan(0);
      expect(box.at, "the month starts at its first week").toBe(0);
      const height = box.bottom - box.top;
      expect(height, "room for a finger to move").toBeGreaterThan(80);
      const far = Math.min(150, height / 2);
      const middle = (box.top + box.bottom) / 2;
      const low = { x: 195, y: middle + far / 2 };
      const high = { x: 195, y: middle - far / 2 };
      const at = async () => (await weeksBox(on)).at;
      const touch = await finger(on);
      const url = on.url();

      await touch.drag(low, 0, -far);
      await expect.poll(at, "a finger moving up scrolls").toBeGreaterThan(0);
      await shot(on, testInfo, "large-text-month-scrolled");

      // At the last week there's nothing left to scroll, and the month stays.
      await weeks.evaluate((el) => (el.scrollTop = el.scrollHeight));
      const last = await at();
      await touch.flick(low, 0, -far);
      await touch.drag(high, 0, far);
      await expect.poll(at, "a finger moving down scrolls").toBeLessThan(last);

      // The same at the first week.
      await weeks.evaluate((el) => (el.scrollTop = 0));
      await touch.flick(high, 0, far);
      await expect(period(on)).toHaveText(monthTitle(testMonth()));
      expect(on.url()).toBe(url);

      // Next moves one month on from where it started, so no swipe moved it.
      await clickReady(on.getByRole("button", { name: "Next", exact: true }));
      await expect(period(on)).toHaveText(monthTitle(nextMonth()));
    } finally {
      await large.close();
    }
  });
});

// A phone's page is first drawn as a wide screen's, with taller weeks, and only
// then made a phone's, which moves where the weeks are scrolled to.
test.describe("A short phone opening this month by its address", () => {
  test.beforeEach(() => {
    test.skip(!onPhone(), "Phone rules");
    test.setTimeout(120_000);
  });

  // The banner only folds by itself once today's week is far enough down to
  // need scrolling to, from about the third week of the month. The month that
  // holds today comes from the server's clock, which can't be set from here, so
  // early in a month this passes either way.
  const SHORT_PHONE = { width: 375, height: 560 };

  /** Opens today's month and waits until it's drawn as a phone's and at rest. */
  async function openThisMonth(page: Page) {
    const today = chapterToday("America/Los_Angeles");
    await page.goto(`/events?view=month&date=${today}`);
    await ready(page);
    const cell = page
      .getByRole("grid")
      .getByRole("gridcell")
      .filter({
        hasText: `${dayLabel(today.slice(0, 7), Number(today.slice(8)))}, `,
      });
    // Only a phone's day is one button.
    await expect(
      cell.getByRole("button", { name: /open in Day view$/ }),
    ).toBeAttached();
    // A scroll is told of a frame after it happens.
    await page.evaluate(async () => {
      for (let i = 0; i < 10; i++)
        await new Promise((frame) => requestAnimationFrame(frame));
    });
  }

  test("Confirm opening this month on a short phone leaves the announcement banner unfolded", async ({
    browser,
  }, testInfo) => {
    const poster = await makePoster();
    const { type, readers } = await makeAudience("Openers");
    const words = `Staying words ${tag()}`;
    await seed(poster, {
      text: `Staying news ${tag()}`,
      audience: toAccountTypes(type),
      ...bannerFor(words, "warning"),
    });
    const { context, page } = await visit(browser, readers[0]!.email, "/");
    try {
      // So a banner that folds is gone at once, not part way.
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize(SHORT_PHONE);
      await openThisMonth(page);
      await expect(bannerOf(page, words)).toBeVisible();
      expect(
        (await seen(page.getByText(words))).length,
        "the banner's words are still on the screen",
      ).toBeGreaterThan(0);
      await shot(page, testInfo, "month-opened-banner");
    } finally {
      await closeContext(context);
    }
  });
});

for (const { device, width, height } of [
  { device: "phone", width: 390, height: 844 },
  { device: "tablet", width: 768, height: 1024 },
  { device: "desktop window", width: 1280, height: 800 },
]) {
  test(`Confirm Week on a ${width}px ${device} opens with its hours scrolled inside their box to 12px above 7 AM, at normal size and at 200%`, async ({}, testInfo) => {
    test.skip(onPhone(), "Sets its own screen size, so it runs once");
    test.setTimeout(120_000);
    const member = await makeMember({
      lastName: `WeekStart${tag()}`,
      signIn: true,
    });
    // At 200% all three screens are narrow enough to be drawn as a phone.
    for (const how of ["page", "browser"] as const) {
      const size = how === "browser" ? "200%" : "normal size";
      // Without enlarging it on the page, the "page" browser is a plain one.
      const { context, close } = await largeTextBrowser(how, {
        viewport: { width, height },
      });
      try {
        await signIn(context, member.email!);
        const page = await context.newPage();
        // The month is the test's own, so nothing starts before 7 AM.
        await open(page, "week", `${testMonth()}-12`);
        if (how === "browser") await enlarge(page, "browser");
        const label = (words: string) =>
          main(page)
            .getByText(words, { exact: true })
            .locator("xpath=self::*[not(ancestor-or-self::*[@inert])]");
        await expect(hourLabel(page)).toBeAttached();
        await expect(async () => {
          const box = await scrollerOf(hourLabel(page), "y");
          expect(box, `${size}: the hours scroll in their box`).not.toBeNull();
          const at = await box!.evaluate((el) => ({
            scrolled: el.scrollTop,
            bottom: el.getBoundingClientRect().bottom,
          }));
          const seven = (await label("7 AM").boundingBox())!;
          const hour = (await label("8 AM").boundingBox())!.y - seven.y;
          expect(
            Math.abs(at.scrolled - (7 * hour - 12)),
            `${size}: scrolled to ${at.scrolled}px with ${hour}px hours`,
          ).toBeLessThanOrEqual(2);
          expect(
            at.bottom,
            `${size}: the box ends on screen`,
          ).toBeLessThanOrEqual((await bottomEdge(page)).y + 1);
          expect(
            await page.evaluate(() => window.scrollY),
            `${size}: the page itself isn't scrolled`,
          ).toBe(0);
        }).toPass({ timeout: 15_000 });
        await shot(page, testInfo, `week-opens-${width}-${how}`);
      } finally {
        await close();
      }
    }
  });
}

// ---- a calendar only some members can see, in the Filter panel -------------------

test.describe("Calendars only some members can see, in the Filter panel", () => {
  /** A member who can see a calendar made for some people, beside one made for everyone. */
  async function memberWithBothKinds(browser: Browser) {
    const { member, context, page } = await asNewMember(browser, "Locked");
    const some = await seedCalendar({ only: [member.id] });
    const everyone = await seedCalendar();
    return { context, page, some, everyone };
  }

  /** The small icon after a calendar's name in the open Filter panel. */
  const iconAfter = (panel: Locator, name: string) =>
    panel
      .getByText(name, { exact: true })
      .locator("xpath=ancestor::label[1]")
      .locator("svg")
      .last();

  test(
    "Confirm a calendar only some members can see has a 16px lock after its name and a row name ending, only some members can see it, and a calendar for everyone has neither",
    // The lock's size and the row's name are the same at both widths, and a
    // phone's sheet lays the rows out differently from a popover.
    { tag: "@both" },
    async ({ browser }, testInfo) => {
      const { context, page, some, everyone } =
        await memberWithBothKinds(browser);
      try {
        await open(page, "list");
        const panel = await openFilter(page);
        await expect(
          panel.getByRole("checkbox", {
            name: `${some.name}, only some members can see it`,
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          panel.getByRole("checkbox", { name: everyone.name, exact: true }),
        ).toBeVisible();
        await expect(
          panel.getByRole("checkbox", {
            name: `${everyone.name}, only some members can see it`,
          }),
        ).toHaveCount(0);

        const lock = iconAfter(panel, some.name);
        await expect(lock).toBeVisible();
        const box = (await lock.boundingBox())!;
        expect(Math.abs(box.width - 16)).toBeLessThanOrEqual(1);
        expect(Math.abs(box.height - 16)).toBeLessThanOrEqual(1);
        // After the name, not before it.
        const name = (await panel
          .getByText(some.name, { exact: true })
          .boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(name.x + name.width - 1);
        // Nothing sits after a calendar for everyone's name in its label (the
        // row's own menu button sits outside the label).
        await expect(
          panel
            .getByText(everyone.name, { exact: true })
            .locator("xpath=ancestor::label[1]")
            .locator("svg"),
        ).toHaveCount(0);
        await shot(page, testInfo, "filter-calendar-for-some-people");
      } finally {
        await closeContext(context);
        await removeCalendar(some.id);
        await removeCalendar(everyone.id);
      }
    },
  );

  test(
    "Confirm hovering the lock shows the tooltip Only some members can see the calendar's name, and a calendar for everyone has no such tooltip",
    // A phone has no hover: the tooltip is for tablet and desktop only, so on
    // a phone the lock is there and a tap shows no tooltip.
    { tag: "@both" },
    async ({ browser }) => {
      const { context, page, some, everyone } =
        await memberWithBothKinds(browser);
      try {
        await open(page, "list");
        const panel = await openFilter(page);
        if (onPhone()) {
          const lock = iconAfter(panel, some.name);
          await expect(lock).toBeVisible();
          // What a phone user gets in place of the tooltip: the row's name.
          await expect(
            panel.getByRole("checkbox", {
              name: `${some.name}, only some members can see it`,
              exact: true,
            }),
          ).toBeVisible();
          // Run the page's own timers past the tooltip's 400ms delay, so a
          // tooltip a tap opens would be there when we look.
          await page.clock.install();
          await lock.tap();
          await page.clock.fastForward(1000);
          await expect(page.getByRole("tooltip")).toHaveCount(0);
          return;
        }
        // Hover the lock first: its tooltip showing proves the delay has run
        // out, so what follows is not just early.
        await iconAfter(panel, some.name).hover();
        await expectShown(page, `Only some members can see ${some.name}`);
        // Moving away takes that tooltip away (a pointer heading for the
        // tooltip itself keeps it open, so go well clear of it), and the
        // calendar for everyone brings no such tooltip of its own.
        await leaveUntil(
          page,
          async () =>
            (await page
              .getByRole("tooltip", {
                name: `Only some members can see ${some.name}`,
              })
              .count()) === 0,
        );
        await panel.getByText(everyone.name, { exact: true }).hover();
        await expectShown(
          page,
          `Only some members can see ${some.name}`,
          false,
        );
        await expectShown(
          page,
          `Only some members can see ${everyone.name}`,
          false,
        );
      } finally {
        await closeContext(context);
        await removeCalendar(some.id);
        await removeCalendar(everyone.id);
      }
    },
  );
});

// The filter column and the two resizable columns on a computer. The window is
// made wide for the tests that need both columns, because at the default
// desktop size the right column gives way (below).

/** The column of filters on the left of the calendar. */
const filtersColumn = (page: Page) =>
  page.getByRole("complementary", { name: "Filters" });

/** The right column holding the member's sign-ups and free time. */
const rightColumn = (page: Page) =>
  page.getByRole("complementary").filter({
    has: page.getByRole("heading", { name: /^Your sign-ups/ }),
  });

const filtersEdge = (page: Page) =>
  page.getByRole("separator", { name: "Resize filters sidebar" });
const rightEdge = (page: Page) =>
  page.getByRole("separator", {
    name: "Resize sign-ups and free time sidebar",
  });

const widthOf = async (edge: Locator) =>
  Number(await edge.getAttribute("aria-valuenow"));

async function wide(page: Page, width = 1700) {
  await page.setViewportSize({ width, height: 900 });
}

/** A member's page at a wide window, on Month, with both columns showing. */
async function bothColumns(browser: Browser, name: string, width = 1700) {
  const made = await asNewMember(browser, name);
  await wide(made.page, width);
  await open(made.page, "month");
  await expect(filtersColumn(made.page)).toBeVisible();
  if (reading()) await expect(rightColumn(made.page)).toBeVisible();
  await hydrated(filtersEdge(made.page));
  if (reading()) await hydrated(rightEdge(made.page));
  return made;
}

/** The server draws the edges before React attaches their handlers; a key or
 * drag that lands in between does nothing. */
const hydrated = (edge: Locator) =>
  expect
    .poll(
      () =>
        edge.evaluate((el) =>
          Object.keys(el).some((key) => key.startsWith("__reactProps$")),
        ),
      { message: "the page has hydrated the column's edge" },
    )
    .toBe(true);

test("Confirm on a computer a Filters column left of the calendar holds Show, the app's calendars, Clear all and each calendar's color and share buttons, and there is no Filter button", async ({
  browser,
}, testInfo) => {
  test.skip(onPhone(), "Computers only");
  const calendar = await makeCalendar();
  const { context, page } = await signedInPage(browser, SEEDED.exec);
  try {
    await wide(page);
    await open(page, "month");
    const aside = filtersColumn(page);
    await expect(aside).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^Filter\b/ }),
      "no Filter button on a computer",
    ).toHaveCount(0);
    await expect(aside.getByRole("menuitemradio")).toContainText([
      "All events",
      "Your sign-ups",
      "Fits your free time",
    ]);
    await expect(
      aside.getByRole("checkbox", { name: calendar.name }),
    ).toBeChecked();
    await expect(
      aside.getByRole("button", { name: `Color for ${calendar.name}` }),
    ).toBeVisible();
    await expect(
      aside.getByRole("button", { name: `Share ${calendar.name} calendar` }),
    ).toBeVisible();
    await expect(
      aside.getByRole("button", { name: "Clear all" }),
    ).toBeVisible();
    const left = (await aside.boundingBox())!;
    const calendarBox = (await main(page).boundingBox())!;
    expect(
      left.x + left.width,
      "the column is left of the calendar",
    ).toBeLessThanOrEqual(calendarBox.x);
    await shot(page, testInfo, "filters-column");
  } finally {
    await closeContext(context);
  }
});

test("Confirm ticking and unticking in the Filters column changes the calendar at once and leaves the column open", async ({
  browser,
}, testInfo) => {
  test.skip(onPhone(), "Computers only");
  const calendar = await makeCalendar();
  const event = await makeCalendarEvent({ calendar });
  const { context, page } = await asNewMember(browser, "Tick");
  try {
    await wide(page);
    await open(page, "month");
    const aside = filtersColumn(page);
    await expect(main(page).getByText(event.title).first()).toBeVisible();
    await untick(aside.getByRole("checkbox", { name: calendar.name }));
    await expect(main(page).getByText(event.title)).toHaveCount(0);
    await expect(
      main(page).getByText(/^Showing \d+ of \d+ calendars\.$/),
    ).toBeVisible();
    await expect(aside, "the column stays open").toBeVisible();
    await clickReady(aside.getByRole("checkbox", { name: calendar.name }));
    await expect(main(page).getByText(event.title).first()).toBeVisible();
    await expect(aside).toBeVisible();
    await clickReady(
      aside.getByRole("menuitemradio", { name: /^Your sign-ups/ }),
    );
    await expect(showChip(page, "Your sign-ups")).toBeVisible();
    await expect(aside).toBeVisible();
    await shot(page, testInfo, "filters-ticked");
  } finally {
    await closeContext(context);
  }
});

// Runs an action and waits for the save of the columns' state to come back, so
// a reload straight after doesn't race the save.
async function savedSidebars(page: Page, action: () => Promise<unknown>) {
  const saved = page.waitForResponse(
    (r) =>
      r.url().includes("/api/events/sidebars") &&
      r.request().method() === "POST",
  );
  await action();
  await saved;
}

test("Confirm Hide filters gives the calendar the column's space, Show filters brings it back with a count of what is on, and the choice is remembered apart from the right column's", async ({
  browser,
}, testInfo) => {
  test.skip(onPhone(), "Computers only");
  test.skip(!reading(), NO_READING);
  const calendar = await makeCalendar();
  const { context, page, member } = await bothColumns(browser, "Hides");
  try {
    const aside = filtersColumn(page);
    const before = (await main(page).boundingBox())!.width;
    await savedSidebars(page, () =>
      clickUntil(page.getByRole("button", { name: "Hide filters" }), () =>
        expect(aside).toHaveCount(0),
      ),
    );
    await expect
      .poll(async () => (await main(page).boundingBox())!.width)
      .toBeGreaterThan(before + 200);
    await expect(
      page.getByRole("button", { name: "Show filters" }),
      "nothing is filtered, so no count",
    ).toBeVisible();
    await expect(
      rightColumn(page),
      "the right column is untouched",
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Show filters" }),
    ).toBeVisible();
    await expect(aside).toHaveCount(0);
    await expect(rightColumn(page)).toBeVisible();
    // The filters' hidden state is saved to the member's account, so a second
    // browser signed in as the same member (no shared cookies) finds it hidden.
    const other = await signedInPage(browser, member.email);
    try {
      await wide(other.page);
      await open(other.page, "month");
      await expect(
        other.page.getByRole("button", { name: "Show filters" }),
      ).toBeVisible();
      await expect(filtersColumn(other.page)).toHaveCount(0);
    } finally {
      await closeContext(other.context);
    }
    await savedSidebars(page, () =>
      clickUntil(page.getByRole("button", { name: "Show filters" }), () =>
        expect(aside).toBeVisible(),
      ),
    );

    // Something filtered, then hidden: the button still says so.
    await untick(aside.getByRole("checkbox", { name: calendar.name }));
    await clickReady(
      aside.getByRole("menuitemradio", { name: /^Your sign-ups/ }),
    );
    await savedSidebars(page, () =>
      clickUntil(page.getByRole("button", { name: "Hide filters" }), () =>
        expect(aside).toHaveCount(0),
      ),
    );
    const sign = page.getByRole("button", { name: "Show filters, 2 on" });
    await expect(sign).toBeVisible();
    await expect(sign).toContainText("2");
    await expect(showChip(page, "Your sign-ups")).toBeVisible();
    await expect(
      page.getByText(/^Showing \d+ of \d+ calendars\.$/),
    ).toBeVisible();
    await shot(page, testInfo, "filters-hidden-with-count");

    // The right column's choice is its own.
    await savedSidebars(page, () =>
      clickUntil(page.getByRole("button", { name: "Show filters, 2 on" }), () =>
        expect(aside).toBeVisible(),
      ),
    );
    await clickUntil(
      page.getByRole("button", { name: `Hide ${column()}` }),
      () => expect(rightColumn(page)).toHaveCount(0),
    );
    await page.reload();
    await expect(rightColumn(page)).toHaveCount(0);
    await expect(
      aside,
      "hiding the right column leaves the filters",
    ).toBeVisible();
  } finally {
    await closeContext(context);
  }
});

test("Confirm both columns' edges are separators with their width, move 16px (48 with Shift) by arrow keys, go to the limits with Home and End, and return to 296px on double-click", async ({
  browser,
}, testInfo) => {
  test.skip(onPhone(), "Computers only");
  test.skip(!reading(), NO_READING);
  const { context, page } = await bothColumns(browser, "Keys");
  try {
    for (const edge of [filtersEdge(page), rightEdge(page)]) {
      await expect(edge).toHaveAttribute("aria-orientation", "vertical");
      await expect(edge).toHaveAttribute("tabindex", "0");
      await expect(edge).toHaveAttribute("aria-valuemin", "240");
      await expect(edge).toHaveAttribute("aria-valuemax", "360");
      await expect(edge).toHaveAttribute("aria-valuenow", "296");

      await edge.focus();
      await page.keyboard.press("ArrowRight");
      const moved = await widthOf(edge);
      expect(Math.abs(moved - 296), "one arrow is 16px").toBe(16);
      await page.keyboard.press("ArrowLeft");
      expect(await widthOf(edge), "the other arrow undoes it").toBe(296);
      await page.keyboard.press("Shift+ArrowRight");
      expect(Math.abs((await widthOf(edge)) - 296), "Shift is 48px").toBe(48);
      await page.keyboard.press("Shift+ArrowLeft");
      expect(await widthOf(edge)).toBe(296);

      await page.keyboard.press("Home");
      expect(await widthOf(edge)).toBe(240);
      await page.keyboard.press("End");
      expect(await widthOf(edge)).toBe(360);
      await page.keyboard.press("Home");
      await edge.dblclick();
      expect(await widthOf(edge), "double-click puts 296px back").toBe(296);
      await page.keyboard.press("End");
      await page.keyboard.press("Home");
      await page.keyboard.press("Enter");
      expect(await widthOf(edge), "Enter puts 296px back").toBe(296);
    }
    await shot(page, testInfo, "column-edges");
  } finally {
    await closeContext(context);
  }
});

test("Confirm dragging a column's edge changes its width on screen, and each column's width is remembered on its own", async ({
  browser,
}, testInfo) => {
  test.skip(onPhone(), "Computers only");
  test.skip(!reading(), NO_READING);
  const { context, page, member } = await bothColumns(browser, "Drags");
  try {
    const drag = async (edge: Locator, by: number) => {
      const at = (await edge.boundingBox())!;
      const x = at.x + at.width / 2;
      const y = at.y + at.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + by / 2, y, { steps: 4 });
      await page.mouse.move(x + by, y, { steps: 4 });
      await page.mouse.up();
    };
    await drag(filtersEdge(page), 40);
    await expect.poll(() => widthOf(filtersEdge(page))).toBe(336);
    expect((await filtersColumn(page).boundingBox())!.width).toBeCloseTo(
      336,
      0,
    );
    await drag(rightEdge(page), -24);
    await expect.poll(() => widthOf(rightEdge(page))).toBe(320);
    expect((await rightColumn(page).boundingBox())!.width).toBeCloseTo(320, 0);
    await drag(filtersEdge(page), 400);
    await expect
      .poll(() => widthOf(filtersEdge(page)), "stops at the maximum")
      .toBe(360);
    await drag(filtersEdge(page), -400);
    await expect
      .poll(() => widthOf(filtersEdge(page)), "stops at the minimum")
      .toBe(240);
    await filtersEdge(page).focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => widthOf(filtersEdge(page))).toBe(256);

    // Both widths are saved to the member's account: a second browser signed
    // in as the same member gets them too.
    const other = await signedInPage(browser, member.email);
    try {
      await wide(other.page);
      await open(other.page, "month");
      await expect
        .poll(
          async () => {
            await other.page.reload();
            return widthOf(filtersEdge(other.page));
          },
          {
            message: "the filters' width follows the member to another browser",
          },
        )
        .toBe(256);
      await other.page.reload();
      await expect.poll(() => widthOf(rightEdge(other.page))).toBe(320);
    } finally {
      await closeContext(other.context);
    }
    await page.reload();
    await expect(filtersColumn(page)).toBeVisible();
    await expect
      .poll(() => widthOf(filtersEdge(page)), {
        message: "the filters' width is remembered",
      })
      .toBe(256);
    await expect
      .poll(() => widthOf(rightEdge(page)), {
        message: "the right column's is its own",
      })
      .toBe(320);
    expect((await filtersColumn(page).boundingBox())!.width).toBeCloseTo(
      256,
      0,
    );
    await shot(page, testInfo, "dragged-widths");
  } finally {
    await closeContext(context);
  }
});

test("Confirm dragging the Filters edge by a fraction of a pixel leaves a whole-pixel width that another browser signed in as the member gets", async ({
  browser,
}) => {
  test.skip(onPhone(), "Computers only");
  const { context, page, member } = await asNewMember(browser, "Fraction");
  try {
    await wide(page);
    await open(page, "month");
    const edge = filtersEdge(page);
    await hydrated(edge);
    const at = (await edge.boundingBox())!;
    const x = at.x + at.width / 2;
    const y = at.y + at.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 10.5, y, { steps: 4 });
    await page.mouse.move(x + 20.5, y, { steps: 4 });
    await page.mouse.up();
    await expect
      .poll(() => widthOf(edge), { message: "the drag widened the column" })
      .toBeGreaterThan(296);
    const width = await widthOf(edge);
    expect(Number.isInteger(width), "the width is a whole number").toBe(true);
    expect(Math.abs(width - 316.5)).toBeLessThanOrEqual(1);

    const other = await signedInPage(browser, member.email);
    try {
      await wide(other.page);
      await open(other.page, "month");
      await expect
        .poll(
          async () => {
            await other.page.reload();
            return widthOf(filtersEdge(other.page));
          },
          { message: "the whole-pixel width follows the member" },
        )
        .toBe(width);
    } finally {
      await closeContext(other.context);
    }
  } finally {
    await closeContext(context);
  }
});

test("Confirm in a window too narrow for both columns at their asked widths, a wider step saves no more than the window can draw, and the other column's saved width is left alone", async ({
  browser,
}) => {
  test.skip(onPhone(), "Computers only");
  test.skip(!reading(), NO_READING);
  const { context, page, member } = await bothColumns(browser, "Asked");
  try {
    // What the app's sidebar and padding take from the window: at 1700 both
    // columns are drawn at 296, so the rest of the row is the calendar.
    const calendarAt1700 = (await main(page).boundingBox())!.width;
    const taken = 1700 - (2 * (296 + 24) + calendarAt1700);
    await wide(page, 1160 + Math.round(taken));
    await expect(filtersColumn(page)).toBeVisible();
    await expect(rightColumn(page)).toBeVisible();
    await expect
      .poll(() => widthOf(filtersEdge(page)), {
        message: "both columns are drawn narrower than the 296px asked",
      })
      .toBeLessThan(296);
    await expect.poll(() => widthOf(rightEdge(page))).toBeLessThan(296);

    const edge = filtersEdge(page);
    expect(
      Number(await edge.getAttribute("aria-valuemax")),
      "the window can draw something",
    ).toBeGreaterThan(0);

    const inWideWindow = async (
      check: (other: Awaited<ReturnType<typeof signedInPage>>) => Promise<void>,
    ) => {
      const other = await signedInPage(browser, member.email);
      try {
        await wide(other.page);
        await open(other.page, "month");
        await check(other);
      } finally {
        await closeContext(other.context);
      }
    };
    const savedWidth = () =>
      inWideWindow(async ({ page: other }) => {
        saved = await widthOf(filtersEdge(other));
        savedRight = await widthOf(rightEdge(other));
      });
    let saved = 0;
    let savedRight = 0;

    await edge.focus();
    let grew = 0;
    for (let press = 0; press < 6; press++) {
      const before = await widthOf(edge);
      await page.keyboard.press("ArrowRight");
      const after = await expect
        .poll(() => widthOf(edge), { timeout: 1500 })
        .toBeGreaterThan(before)
        .then(
          () => true,
          () => false,
        );
      if (!after) break;
      grew++;
    }
    expect(grew, "an ArrowRight press widens the drawn width").toBeGreaterThan(
      0,
    );
    expect(grew, "the width stops growing").toBeLessThan(6);

    await savedWidth();
    expect(
      saved,
      "something wider than the drawn width is saved",
    ).toBeGreaterThan(0);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await inWideWindow(async ({ page: other }) => {
      await expect
        .poll(
          async () => {
            await other.reload();
            return widthOf(filtersEdge(other));
          },
          { message: "presses past what can be drawn save nothing more" },
        )
        .toBe(saved);
      expect(
        await widthOf(rightEdge(other)),
        "the right column's saved width was never touched",
      ).toBe(296);
      expect(savedRight).toBe(296);

      const edgeHere = filtersEdge(other);
      await hydrated(edgeHere);
      await edgeHere.focus();
      await other.keyboard.press("Enter");
      await expect
        .poll(() => widthOf(edgeHere), {
          message: "Enter puts the normal 296px back",
        })
        .toBe(296);
      expect(await widthOf(rightEdge(other))).toBe(296);
    });

    // A fresh member, so the 1160 widening above can't have raised the drawn
    // width to its maximum already.
    const squeezed = await bothColumns(browser, "Squeezed");
    try {
      const sp = squeezed.page;
      await wide(sp, 1120 + Math.round(taken));
      await expect(filtersColumn(sp)).toBeVisible();
      const edgeNarrow = filtersEdge(sp);
      await expect
        .poll(() => widthOf(edgeNarrow), {
          message: "the filters are drawn narrower than the 296px asked",
        })
        .toBeLessThan(296);
      const before = await widthOf(edgeNarrow);
      await edgeNarrow.focus();
      await sp.keyboard.press("ArrowRight");
      await expect
        .poll(() => widthOf(edgeNarrow), {
          message:
            "an ArrowRight press widens the drawn width; it is not stuck",
        })
        .toBeGreaterThan(before);
    } finally {
      await closeContext(squeezed.context);
    }
  } finally {
    await closeContext(context);
  }
});

test("Confirm in a narrow window with the Filters column drawn at its most, Enter and double-click on its edge save the normal 296px width", async ({
  browser,
}) => {
  test.skip(onPhone(), "Computers only");
  test.skip(!reading(), NO_READING);
  const { context, page, member } = await bothColumns(browser, "Normal");
  try {
    const calendarAt1700 = (await main(page).boundingBox())!.width;
    const taken = 1700 - (2 * (296 + 24) + calendarAt1700);
    await wide(page, 1120 + Math.round(taken));
    const edge = filtersEdge(page);
    await expect(filtersColumn(page)).toBeVisible();
    await expect
      .poll(() => widthOf(edge), {
        message: "the filters are drawn narrower than the 296px asked",
      })
      .toBeLessThan(296);

    const savedWidth = async () => {
      const other = await signedInPage(browser, member.email);
      try {
        await wide(other.page);
        await open(other.page, "month");
        return await widthOf(filtersEdge(other.page));
      } finally {
        await closeContext(other.context);
      }
    };

    const askLess = async () => {
      await edge.focus();
      await expect
        .poll(
          async () =>
            (await widthOf(edge)) ===
            Number(await edge.getAttribute("aria-valuemax")),
          { message: "the drawn width is the most the row can hold" },
        )
        .toBe(true);
      const before = await widthOf(edge);
      expect(before, "the most the row can hold is under 296").toBeLessThan(
        296,
      );
      await page.keyboard.press("ArrowLeft");
      await expect
        .poll(() => widthOf(edge), {
          message: "one arrow narrows the drawing by 16px at once",
        })
        .toBe(before - 16);
      await expect
        .poll(savedWidth, {
          message: "the width saved is the width drawn, below 296",
        })
        .toBe(before - 16);
    };

    await hydrated(edge);
    // The right column asks for its narrowest, leaving the Filters column room.
    await rightEdge(page).focus();
    await page.keyboard.press("Home");
    await askLess();
    await edge.focus();
    await page.keyboard.press("Enter");
    await expect
      .poll(savedWidth, { message: "Enter saves the normal 296px width" })
      .toBe(296);

    await askLess();
    await edge.dblclick();
    await expect
      .poll(savedWidth, {
        message: "double-click saves the normal 296px width",
      })
      .toBe(296);
  } finally {
    await closeContext(context);
  }
});

test("Confirm in a window where the Filters column can't be drawn at its widest, End and the arrow keys change the width on screen at once, from the width drawn", async ({
  browser,
}) => {
  test.skip(onPhone(), "Computers only");
  test.skip(!reading(), NO_READING);
  const { context, page } = await bothColumns(browser, "Capped");
  try {
    // A row that holds the filters and the calendar's 560px but no more than
    // 296px of column, so the right column has given way and the most the
    // filters can be drawn at is well under 360.
    const calendarAt1700 = (await main(page).boundingBox())!.width;
    const taken = 1700 - (2 * (296 + 24) + calendarAt1700);
    await wide(page, 880 + Math.round(taken));
    await expect(filtersColumn(page)).toBeVisible();
    await expect(rightColumn(page)).toHaveCount(0);
    const edge = filtersEdge(page);
    await expect
      .poll(async () => Number(await edge.getAttribute("aria-valuemax")), {
        message: "the most the window can draw is under 360",
      })
      .toBeLessThan(360);
    const drawn = await widthOf(edge);
    const max = Number(await edge.getAttribute("aria-valuemax"));
    expect(drawn).toBeLessThanOrEqual(max);

    await edge.focus();
    await page.keyboard.press("End");
    await expect
      .poll(() => widthOf(edge), { message: "End draws the most it can" })
      .toBe(max);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    expect(await widthOf(edge), "nothing wider can be drawn").toBe(max);

    await page.keyboard.press("ArrowLeft");
    await expect
      .poll(() => widthOf(edge), {
        message: "one arrow narrows it by 16px from the width drawn",
      })
      .toBe(max - 16);
    expect((await filtersColumn(page).boundingBox())!.width).toBeCloseTo(
      max - 16,
      0,
    );

    await wide(page, 1700);
    await expect(filtersColumn(page)).toBeVisible();
    expect(
      await widthOf(edge),
      "a wider window doesn't draw wider than was last shown",
    ).toBe(max - 16);
  } finally {
    await closeContext(context);
  }
});

for (const windowWidth of [1432, 1472]) {
  test(`Confirm in a ${windowWidth}px window, End draws the filters as wide as they fit, every arrow press after it narrows the drawing at once, and the width saved is the width drawn`, async ({
    browser,
  }) => {
    test.skip(onPhone(), "Computers only");
    const { context, page, member } = await asNewMember(
      browser,
      `Squeezed${windowWidth}`,
    );
    try {
      await wide(page, windowWidth);
      await open(page, "month");
      await expect(filtersColumn(page)).toBeVisible();
      const edge = filtersEdge(page);
      await hydrated(edge);
      const drawnWidth = async () =>
        Math.round((await filtersColumn(page).boundingBox())!.width);

      const sent: number[] = [];
      page.on("request", (request) => {
        if (
          request.url().includes("/api/events/sidebars") &&
          request.method() === "POST"
        ) {
          const body = request.postData() ?? "";
          for (const found of body.matchAll(/"filtersWidth"\s*:\s*(\d+)/g))
            sent.push(Number(found[1]));
        }
      });

      await edge.focus();
      await page.keyboard.press("End");
      await expect
        .poll(async () => (await widthOf(edge)) === (await drawnWidth()), {
          message: "End: the width the handle reports is the width drawn",
        })
        .toBe(true);
      let drawn = await drawnWidth();
      for (let press = 1; press <= 3; press += 1) {
        await page.keyboard.press("ArrowLeft");
        const expected = Math.max(240, drawn - 16);
        if (drawn > 240) {
          await expect
            .poll(drawnWidth, {
              timeout: 2_000,
              message: `ArrowLeft press ${press} narrows the drawing by 16px, down to 240px at least, at once`,
            })
            .toBe(expected);
        } else {
          expect(await drawnWidth(), "already at the 240px minimum").toBe(240);
        }
        drawn = expected;
        expect(await widthOf(edge), "the reported width is the drawn one").toBe(
          drawn,
        );
      }

      await expect
        .poll(() => sent.at(-1), {
          message: "the width sent to be saved is the width drawn",
        })
        .toBe(drawn);
      await page.reload();
      await expect(filtersColumn(page)).toBeVisible();
      expect(
        await drawnWidth(),
        "after a reload the width drawn is the width last drawn",
      ).toBe(drawn);
      expect(member.email).toBeTruthy();
    } finally {
      await closeContext(context);
    }
  });
}

test("Confirm switching the view and reloading at once draws the view just picked, even when the save is slow", async ({
  browser,
}) => {
  test.skip(onPhone(), "Computers only");
  const { context, page } = await asNewMember(browser, "QuickView");
  try {
    // The server answers at once and the answer is held back on its way to the
    // page: a slow response, so the page is reloaded while the save is still
    // in flight from its point of view.
    const answered: string[] = [];
    let reachedServer = () => {};
    const saved = new Promise<void>((done) => {
      reachedServer = done;
    });
    await page.route("**/*", async (route) => {
      if (new URL(route.request().url()).pathname === "/api/events/view") {
        const response = await route.fetch().catch(() => undefined);
        if (!response) return;
        answered.push(`${response.status()} ${await response.text()}`);
        reachedServer();
        await new Promise((done) => setTimeout(done, 4_000));
        await route.fulfill({ response }).catch(() => undefined);
        return;
      }
      await route.continue().catch(() => undefined);
    });
    await wide(page);
    await open(page, "month");
    expect(await currentView(page)).toBe("Month");

    await clickReady(
      page
        .getByRole("radiogroup", { name: "View" })
        .getByRole("radio", { name: "List", exact: true }),
    );
    await Promise.race([
      saved,
      new Promise((_, fail) =>
        setTimeout(
          () => fail(new Error("the view was never sent to the server")),
          3_000,
        ),
      ),
    ]);
    await page.reload();
    await page.unroute("**/*");
    expect(answered, "the server saved the view").toEqual([
      expect.stringMatching(/^200 /),
    ]);
    expect(
      await currentView(page),
      "the page draws the view picked just before the reload",
    ).toBe("List");
  } finally {
    await closeContext(context);
  }
});

test("Confirm Hide filters followed at once by a reload keeps the filters hidden, and the save that was in flight lands for another browser signed in as the member", async ({
  browser,
}) => {
  test.skip(onPhone(), "Computers only");
  const { context, page, member } = await asNewMember(browser, "Quick");
  try {
    await wide(page);
    await open(page, "month");
    await expect(filtersColumn(page)).toBeVisible();
    await clickReady(page.getByRole("button", { name: "Hide filters" }));
    await expect
      .poll(
        async () => {
          await page.reload();
          return page.getByRole("button", { name: "Show filters" }).isVisible();
        },
        {
          message: "the filters stay hidden after the reload",
          timeout: 15_000,
        },
      )
      .toBe(true);
    await expect(filtersColumn(page)).toHaveCount(0);

    const other = await signedInPage(browser, member.email);
    try {
      await wide(other.page);
      await open(other.page, "month");
      await expect
        .poll(
          async () => {
            await other.page.reload();
            return other.page
              .getByRole("button", { name: "Show filters" })
              .isVisible();
          },
          { message: "the choice was saved before the page went away" },
        )
        .toBe(true);
    } finally {
      await closeContext(other.context);
    }
  } finally {
    await closeContext(context);
  }
});

test("Confirm a width change followed at once by a reload is still saved for another browser signed in as the member", async ({
  browser,
}) => {
  test.skip(onPhone(), "Computers only");
  const { context, page, member } = await asNewMember(browser, "QuickWidth");
  try {
    await wide(page);
    await open(page, "month");
    const edge = filtersEdge(page);
    await expect(filtersColumn(page)).toBeVisible();
    const before = await widthOf(edge);
    await edge.focus();
    await page.keyboard.press("ArrowRight");
    await expect
      .poll(
        async () => {
          await page.reload();
          return widthOf(filtersEdge(page));
        },
        {
          message: "the wider width shows after the reload",
          timeout: 15_000,
        },
      )
      .toBeGreaterThan(before);

    const other = await signedInPage(browser, member.email);
    try {
      await wide(other.page);
      await open(other.page, "month");
      await expect
        .poll(
          async () => {
            await other.page.reload();
            return widthOf(filtersEdge(other.page));
          },
          { message: "the width was saved before the page went away" },
        )
        .toBeGreaterThan(before);
    } finally {
      await closeContext(other.context);
    }
  } finally {
    await closeContext(context);
  }
});

test("Confirm quick repeated Hide filters and Show filters clicks followed at once by a reload save the last choice for another browser signed in as the member", async ({
  browser,
}) => {
  test.skip(onPhone(), "Computers only");
  const { context, page, member } = await bothColumns(browser, "Flicker");
  const hide = (p: Page) => p.getByRole("button", { name: "Hide filters" });
  const show = (p: Page) => p.getByRole("button", { name: "Show filters" });
  const shownOnReload = (p: Page, button: (p: Page) => Locator) => async () => {
    await p.reload();
    return button(p).isVisible();
  };
  // Keeps the first save in flight until the page goes away, so the clicks
  // after it find a save in flight and are queued behind it.
  const holdFirstSave = async (p: Page) => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let first = true;
    await p.route("**/api/events/sidebars", async (route) => {
      if (first) {
        first = false;
        await held;
        await route.abort().catch(() => undefined);
        return;
      }
      await route.continue();
    });
    return () => p.once("framenavigated", () => release());
  };
  try {
    const releaseOnReload = await holdFirstSave(page);
    await hide(page).click();
    await show(page).click();
    await hide(page).click();
    releaseOnReload();
    await expect
      .poll(shownOnReload(page, show), {
        message: "the last click, Hide filters, is what shows after the reload",
        timeout: 15_000,
      })
      .toBe(true);

    const other = await signedInPage(browser, member.email);
    try {
      await wide(other.page);
      await open(other.page, "month");
      await expect
        .poll(shownOnReload(other.page, show), {
          message: "the hidden choice is what the other browser shows",
          timeout: 15_000,
        })
        .toBe(true);
      await expect(filtersColumn(other.page)).toHaveCount(0);

      await hydrated(show(page));
      await page.unrouteAll({ behavior: "ignoreErrors" });
      const releaseAgain = await holdFirstSave(page);
      await show(page).click();
      await hide(page).click();
      await show(page).click();
      releaseAgain();
      await expect
        .poll(shownOnReload(page, hide), {
          message:
            "the last click, Show filters, is what shows after the reload",
          timeout: 15_000,
        })
        .toBe(true);

      await expect
        .poll(shownOnReload(other.page, hide), {
          message: "the shown choice is what the other browser shows",
          timeout: 15_000,
        })
        .toBe(true);
      await expect(filtersColumn(other.page)).toBeVisible();
    } finally {
      await closeContext(other.context);
    }
  } finally {
    await closeContext(context);
  }
});

test("Confirm with both columns at their widest the calendar keeps 560px and the columns cut nothing off, and at the narrowest the column's contents still fit", async ({
  browser,
}, testInfo) => {
  test.skip(onPhone(), "Computers only");
  test.skip(!reading(), NO_READING);
  await makeCalendar();
  const { context, page } = await bothColumns(browser, "Limits", 1500);
  try {
    await filtersEdge(page).focus();
    await page.keyboard.press("End");
    await rightEdge(page).focus();
    await page.keyboard.press("End");
    await expect
      .poll(async () => (await main(page).boundingBox())!.width, {
        message: "the calendar is never narrower than 560px",
      })
      .toBeGreaterThanOrEqual(559);
    const held = await widthOf(filtersEdge(page));
    expect(held).toBeGreaterThanOrEqual(240);
    expect(held).toBeLessThanOrEqual(360);

    await filtersEdge(page).focus();
    await page.keyboard.press("Home");
    await rightEdge(page).focus();
    await page.keyboard.press("Home");
    for (const aside of [filtersColumn(page), rightColumn(page)]) {
      expect(
        await aside.evaluate((el) => el.scrollWidth - el.clientWidth),
        "nothing is cut off sideways",
      ).toBeLessThanOrEqual(1);
    }
    await shot(page, testInfo, "column-limits");
  } finally {
    await closeContext(context);
  }
});

test("Confirm in a smaller window the right column goes first, then the Filters column gives way to the Filter button, without changing what the member chose", async ({
  browser,
}, testInfo) => {
  test.skip(onPhone(), "Computers only");
  test.skip(!reading(), NO_READING);
  const { context, page } = await bothColumns(browser, "Smaller");
  try {
    await wide(page, 1300);
    await expect(filtersColumn(page)).toBeVisible();
    await expect(rightColumn(page)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: `Show ${column()}` }),
      "the right column can still be opened",
    ).toBeVisible();
    expect((await main(page).boundingBox())!.width).toBeGreaterThanOrEqual(559);

    await wide(page, 1050);
    await expect(filtersColumn(page)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Hide filters" }),
    ).toHaveCount(0);
    const panel = await openFilter(page);
    await expect(panel.getByRole("menuitemradio")).toContainText([
      "All events",
      "Your sign-ups",
      "Fits your free time",
    ]);
    await closeFilter(page);
    await shot(page, testInfo, "filters-fallback");

    await wide(page, 1700);
    await expect(filtersColumn(page)).toBeVisible();
    await expect(rightColumn(page)).toBeVisible();
    expect(await widthOf(filtersEdge(page))).toBe(296);
  } finally {
    await closeContext(context);
  }
});

test("Confirm a tablet and a phone keep the Filter button and its panel, with no Filters column", async ({
  browser,
}, testInfo) => {
  const { context, page } = await asNewMember(browser, "Small");
  try {
    if (!onPhone()) await page.setViewportSize({ width: 768, height: 1024 });
    await open(page, "month");
    await expect(filterButton(page)).toBeVisible();
    await expect(filtersColumn(page)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /^(Hide|Show) filters/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("separator", { name: "Resize filters sidebar" }),
    ).toHaveCount(0);
    const panel = await openFilter(page);
    await expect(
      panel.getByRole("menuitemradio", { name: "All events" }),
    ).toBeVisible();
    await shot(page, testInfo, "small-screen-filter-button");
  } finally {
    await closeContext(context);
  }
});

test("Confirm in Day, Week and Month on a computer the calendar and the Filters column reach the bottom of the window", async ({
  browser,
}, testInfo) => {
  test.skip(onPhone(), "Computers only");
  const { context, page } = await asNewMember(browser, "Bottom");
  try {
    for (const view of ["day", "week", "month"]) {
      await open(page, view);
      await expect(filtersColumn(page)).toBeVisible();
      const height = page.viewportSize()!.height;
      for (const part of [main(page), filtersColumn(page)]) {
        await expect(async () => {
          const box = (await part.boundingBox())!;
          const gap = height - (box.y + box.height);
          expect(gap, `${view} reaches the bottom`).toBeGreaterThanOrEqual(0);
          expect(gap, `${view} reaches the bottom`).toBeLessThan(40);
        }).toPass();
      }
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              document.scrollingElement!.scrollHeight <= window.innerHeight + 1,
          ),
        )
        .toBe(true);
    }
    await shot(page, testInfo, "reaches-bottom");
  } finally {
    await closeContext(context);
  }
});
