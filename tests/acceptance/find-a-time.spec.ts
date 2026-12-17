import type { Browser, Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { makeAudienceEvent } from "./events-helpers";
import {
  cellLabel,
  connect,
  makeAccountTypeAudience,
  personal,
  plusDays,
  setGoogle,
  sundayAhead,
  today,
  type Person,
} from "./free-time-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";

// The "Find a time" tab on the event form: the free-time heat map used to pick
// an event's time. The map's own page is in free-time.spec.ts.
//
// Assumptions the build must match (the design gives no exact accessible name):
// - The form has underline tabs with the roles "tab" named "Event details" (to
//   start) and "Find a time", and the map is in a "tabpanel" named "Find a
//   time". Without the tab the map isn't in the page at all.
// - The map is a table with role "grid"; each cell has role "gridcell" and the
//   same accessible name as on the Free time page ("Wednesday, February 10,
//   1:00 PM: 1 of 2 free"). Past half hours are empty gridcells with no name.
//   Rows have role "row" and the hour labels are "rowheader"s ("1 PM"); the
//   :30 rows' header text is "1:30 PM". The day headers are "columnheader"s.
// - The week row's buttons are named "Previous week", "This week" and "Next
//   week". The phone and tablet button is named "Show all hours", and
//   "Show fewer hours" once pressed.
// - The time line's fields are labelled "Start date", "Start time", "End time"
//   and "End date" (dates read "Thu, Feb 11", times "2:00 PM"), as in events.spec.ts.
// - Picking is done with the mouse (pointer events). A pointer inside a cell
//   picks that cell. The outline of the event's time covers its cells; a
//   pointer pressed on the outline's body (more than 10px from its top and
//   bottom edges) moves it, one within 2px inside its top or bottom edge
//   resizes it. Letting go sets the fields.
// - Who can sign up is the "Who can sign up" select outside the tabs, so it
//   can be changed while Find a time is open.
//
// With calendar reading switched off there is no tab row; both end-to-end
// servers switch every feature on or every feature off together, and with all
// off the event form is not found at all, so that case has no test here.

needsDatabase();

// The map loads its counts from the server after the tab opens, and the tests
// make members and connect calendars first, so give both more time than the
// defaults when the machine is busy.
test.describe.configure({ timeout: 90_000 });
const LOAD = { timeout: 30_000 };

const WEEK = sundayAhead(2);
const NEXT_WEEK = sundayAhead(3);
const WEDNESDAY = plusDays(WEEK, 3);
const THURSDAY = plusDays(WEEK, 4);
const FRIDAY = plusDays(WEEK, 5);
const SATURDAY = plusDays(WEEK, 6);

const isDesktop = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1024;

/** "Thu, Feb 11", as the date fields show it. */
function shortDate(date: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date(`${date}T12:00:00Z`));
}

const dateText = (date: string) =>
  new RegExp(
    `${shortDate(date).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\d)`,
  );

/** A cell by its accessible name up to the counts. */
function cellAt(page: Page, date: string, time: string, counts?: string) {
  const label = cellLabel(date, time).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return page.getByRole("gridcell", {
    name: counts
      ? `${cellLabel(date, time)}: ${counts}`
      : new RegExp(`^${label}: `),
  });
}

const grid = (page: Page) => page.getByRole("grid");
const rowsOf = (page: Page) =>
  grid(page)
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader") });

async function expectTimeLine(
  page: Page,
  want: { date: string; start: string; end: string },
) {
  await expect(page.getByLabel("Start date")).toContainText(
    dateText(want.date),
  );
  await expect(page.getByLabel("Start time")).toHaveValue(want.start);
  await expect(page.getByLabel("End time")).toHaveValue(want.end);
  await expect(page.getByLabel("End date")).toContainText(dateText(want.date));
}

async function timeLine(page: Page) {
  return {
    startDate: await page.getByLabel("Start date").innerText(),
    start: await page.getByLabel("Start time").inputValue(),
    end: await page.getByLabel("End time").inputValue(),
    endDate: await page.getByLabel("End date").innerText(),
  };
}

/** An event on Wednesday from 2:00 to 4:00 PM, two weeks ahead, opened on its Find a time tab. */
async function openFindATime(page: Page) {
  const id = await makeAudienceEvent({
    title: `Find a time ${Math.random().toString(36).slice(2, 8)}`,
    starts: `${WEDNESDAY}T14:00`,
    ends: `${WEDNESDAY}T16:00`,
  });
  await page.goto(`/events/${id}/edit`);
  await expect(
    page.getByRole("heading", { name: "Edit event", level: 1 }),
  ).toBeVisible();
  await click(page.getByRole("tab", { name: "Find a time" }));
  await expect(grid(page)).toBeVisible(LOAD);
  return id;
}

/** Scrolls a cell to the middle of the window so the cells around it can be reached with the mouse. */
async function anchor(page: Page, date: string, time: string) {
  await cellAt(page, date, time)
    .first()
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
}

/** The box of a cell, in the window. Call `anchor` first. */
async function box(page: Page, date: string, time: string) {
  const b = await cellAt(page, date, time).first().boundingBox();
  if (!b) throw new Error(`No cell ${date} ${time}.`);
  return b;
}

type Point = { x: number; y: number };
const middle = (b: {
  x: number;
  y: number;
  width: number;
  height: number;
}): Point => ({
  x: b.x + b.width / 2,
  y: b.y + b.height / 2,
});
/** Inside the cell, 14px below its top: clear of the outline's 10px edge areas. */
const body = (b: { x: number; y: number; width: number }): Point => ({
  x: b.x + b.width / 2,
  y: b.y + 14,
});
/** Inside the cell, 2px under its top. */
const topEdge = (b: { x: number; y: number; width: number }): Point => ({
  x: b.x + b.width / 2,
  y: b.y + 2,
});
/** Inside the cell, 2px above its bottom. */
const bottomEdge = (b: {
  x: number;
  y: number;
  width: number;
  height: number;
}): Point => ({ x: b.x + b.width / 2, y: b.y + b.height - 2 });

const clickAt = (page: Page, p: Point) => page.mouse.click(p.x, p.y);

async function drag(page: Page, from: Point, to: Point) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

/** A member opens HQ, as they would any day, so HQ refreshes what it keeps of their calendar. */
async function usesHq(
  browser: Browser,
  baseURL: string | undefined,
  p: Person,
) {
  const context = await browser.newContext({ baseURL });
  await signIn(context, p.email);
  const response = await context.request.get("/events");
  expect(response.ok()).toBe(true);
  await context.close();
}

/**
 * Connects one member who has an account type this term, so "Everyone who can
 * see it" has a connected calendar and the form shows the map, not the
 * "No calendars connected" state. Each test needs its own, because the seeded
 * database has nobody connected.
 */
async function someoneConnected(browser: Browser, baseURL: string | undefined) {
  const [person] = (await makeAccountTypeAudience(1)).people;
  await setGoogle(person.address, [
    personal(person.address, THURSDAY, "09:00", "10:00", "Dentist visit"),
  ]);
  await connect(person.userId, person.address);
  await usesHq(browser, baseURL, person);
}

// Same helpers as events.spec.ts, for the audience picker.
async function choose(field: Locator, option: string) {
  const isNative = await field.evaluate((el) => el.tagName === "SELECT");
  if (isNative) {
    await field.selectOption({ label: option });
  } else {
    await click(field);
    await field.page().getByRole("option", { name: option }).first().click();
  }
}

async function pickAudience(page: Page, name: string) {
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const picker = page
    .getByPlaceholder("Search account types, groups and positions")
    .first();
  await click(picker);
  const sheetSearch = page.getByRole("dialog").getByRole("combobox");
  if (isPhone(page)) await expect(sheetSearch.last()).toBeVisible();
  if (await sheetSearch.count()) await sheetSearch.last().fill(name);
  else await page.keyboard.type(name);
  await click(page.getByRole("option", { name: new RegExp(name) }).first());
  const done = page.getByRole("button", { name: "Done" });
  if (isPhone(page) && (await done.isVisible())) {
    await click(done);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } else await page.keyboard.press("Escape");
}

test("Confirm the event form shows Event details without the heat map, and the Find a time tab shows the map for who can sign up on the week of the event's start date", async ({
  context,
  page,
  browser,
  baseURL,
}, testInfo) => {
  await someoneConnected(browser, baseURL);
  await signIn(context, SEEDED.exec);
  const id = await makeAudienceEvent({
    title: "Find a time week",
    starts: `${WEDNESDAY}T14:00`,
    ends: `${WEDNESDAY}T16:00`,
  });
  await page.goto(`/events/${id}/edit`);
  await expect(
    page.getByRole("heading", { name: "Edit event", level: 1 }),
  ).toBeVisible();

  // It opens on Event details, with no map anywhere in the page.
  await expect(
    page.getByRole("tab", { name: "Event details", selected: true }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "Find a time" })).toBeVisible();
  await expect(grid(page)).toHaveCount(0);

  await click(page.getByRole("tab", { name: "Find a time" }));
  await expect(
    page.getByRole("tab", { name: "Find a time", selected: true }),
  ).toBeVisible();
  const panel = page.getByRole("tabpanel", { name: "Find a time" });
  await expect(panel.getByText("Who can sign up").first()).toBeVisible();
  await expect(panel.getByText("Everyone who can see it")).toBeVisible();

  // The week of the event's start date: Wednesday's cells are there, last week's aren't.
  await expect(cellAt(page, WEDNESDAY, "2:00 PM")).toBeVisible(LOAD);
  await expect(cellAt(page, plusDays(WEDNESDAY, -7), "2:00 PM")).toHaveCount(0);
  await shot(page, testInfo, "find-a-time-tab");

  // Back to the details: the map goes.
  await click(page.getByRole("tab", { name: "Event details" }));
  await expect(grid(page)).toHaveCount(0);
});

test("Confirm clicking a cell picks that half hour and dragging up or down a day picks the stretch, and the start date, start time and end time follow", async ({
  context,
  page,
  browser,
  baseURL,
}, testInfo) => {
  await someoneConnected(browser, baseURL);
  await signIn(context, SEEDED.exec);
  await openFindATime(page);
  await expectTimeLine(page, {
    date: WEDNESDAY,
    start: "2:00 PM",
    end: "4:00 PM",
  });
  await anchor(page, THURSDAY, "1:30 PM");

  // A click alone is 30 minutes.
  await clickAt(page, middle(await box(page, THURSDAY, "1:00 PM")));
  await expectTimeLine(page, {
    date: THURSDAY,
    start: "1:00 PM",
    end: "1:30 PM",
  });

  // Dragging down a day picks every cell from the first to the last, both included.
  // (The rows shown on a phone follow the event's time, so find the cells afresh.)
  await anchor(page, FRIDAY, "2:00 PM");
  await drag(
    page,
    middle(await box(page, FRIDAY, "1:00 PM")),
    middle(await box(page, FRIDAY, "2:30 PM")),
  );
  await expectTimeLine(page, {
    date: FRIDAY,
    start: "1:00 PM",
    end: "3:00 PM",
  });
  await shot(page, testInfo, "find-a-time-picked");

  // Dragging up picks the same stretch.
  await anchor(page, SATURDAY, "2:00 PM");
  await drag(
    page,
    middle(await box(page, SATURDAY, "2:30 PM")),
    middle(await box(page, SATURDAY, "1:00 PM")),
  );
  await expectTimeLine(page, {
    date: SATURDAY,
    start: "1:00 PM",
    end: "3:00 PM",
  });
});

test("Confirm past half hours can't be picked", async ({
  context,
  page,
  browser,
  baseURL,
}) => {
  // The first 7:00 AM slot of a Sunday is the only past cell there is when
  // today is a Sunday morning before it; every other day has whole days behind it.
  const todayIndex = new Date(`${today()}T12:00:00Z`).getUTCDay();
  const pacificNow = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Los_Angeles",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date());
  test.skip(
    todayIndex === 0 && pacificNow < "07:30",
    "On a Sunday before 7:30 AM Pacific no half hour of the week has passed.",
  );
  const rowName = todayIndex === 0 ? "7 AM" : "10 AM";

  await someoneConnected(browser, baseURL);
  await signIn(context, SEEDED.exec);
  await page.goto("/events/new");
  await expect(
    page.getByRole("heading", { name: "New event", level: 1 }),
  ).toBeVisible();
  await click(page.getByRole("tab", { name: "Find a time" }));
  await expect(grid(page)).toBeVisible(LOAD);
  // The map opens on the event's week, which is the one after this when it's
  // late on a Saturday: go to this week, which doesn't change the event.
  const thisWeek = page.getByRole("button", { name: "This week" });
  if (await thisWeek.isEnabled()) await click(thisWeek);
  const showAll = page.getByRole("button", { name: "Show all hours" });
  if (await showAll.isVisible()) await click(showAll);

  const before = await timeLine(page);
  const past = rowsOf(page)
    .filter({
      has: page.getByRole("rowheader", { name: rowName, exact: true }),
    })
    .getByRole("gridcell")
    .first();
  await expect(past).toHaveAccessibleName("");
  await past.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const b = (await past.boundingBox())!;
  await clickAt(page, middle(b));
  // Nothing moved. Then a later cell does pick, so the click above could have.
  expect(await timeLine(page)).toEqual(before);
  await click(page.getByRole("button", { name: "Next week" }));
  const tuesday = plusDays(sundayAhead(1), 2);
  // The map swaps its cells when the week changes, so a click can land as it
  // does: click again until it takes (the same cell, so the same pick).
  await expect(async () => {
    await anchor(page, tuesday, "6:00 PM");
    await clickAt(page, middle(await box(page, tuesday, "6:00 PM")));
    await expect(page.getByLabel("Start time")).toHaveValue("6:00 PM", {
      timeout: 2_000,
    });
  }).toPass({ timeout: 20_000 });
  await expectTimeLine(page, {
    date: tuesday,
    start: "6:00 PM",
    end: "6:30 PM",
  });
});

test("Confirm dragging inside the event's outline moves it to that day and time keeping its length", async ({
  context,
  page,
  browser,
  baseURL,
}, testInfo) => {
  await someoneConnected(browser, baseURL);
  await signIn(context, SEEDED.exec);
  await openFindATime(page);
  await anchor(page, THURSDAY, "3:00 PM");

  // Grab the first cell of the outlined 2:00 to 4:00 PM, drop it on Friday 12:30 PM.
  await drag(
    page,
    body(await box(page, WEDNESDAY, "2:00 PM")),
    body(await box(page, FRIDAY, "12:30 PM")),
  );
  await expectTimeLine(page, {
    date: FRIDAY,
    start: "12:30 PM",
    end: "2:30 PM",
  });
  await shot(page, testInfo, "find-a-time-moved");
});

test("Confirm dragging the outline's bottom edge changes the end and its top edge changes the start", async ({
  context,
  page,
  browser,
  baseURL,
}) => {
  await someoneConnected(browser, baseURL);
  await signIn(context, SEEDED.exec);
  await openFindATime(page);
  await anchor(page, WEDNESDAY, "3:00 PM");

  // The top edge, from the start of 2:00 PM up to the start of 1:00 PM.
  await drag(
    page,
    topEdge(await box(page, WEDNESDAY, "2:00 PM")),
    topEdge(await box(page, WEDNESDAY, "1:00 PM")),
  );
  await expectTimeLine(page, {
    date: WEDNESDAY,
    start: "1:00 PM",
    end: "4:00 PM",
  });

  // The bottom edge, from the end of 3:30 PM down to the end of 4:30 PM. (The rows
  // shown on a phone follow the event's time, so find the cells afresh.)
  await anchor(page, WEDNESDAY, "3:00 PM");
  await drag(
    page,
    bottomEdge(await box(page, WEDNESDAY, "3:30 PM")),
    bottomEdge(await box(page, WEDNESDAY, "4:30 PM")),
  );
  await expectTimeLine(page, {
    date: WEDNESDAY,
    start: "1:00 PM",
    end: "5:00 PM",
  });
});

test("Confirm phones and tablets show 12 rows around the event's time with Show all hours, and desktop shows every row", async ({
  context,
  page,
  browser,
  baseURL,
}, testInfo) => {
  await someoneConnected(browser, baseURL);
  await signIn(context, SEEDED.exec);
  await openFindATime(page);

  if (isDesktop(page)) {
    await expect(rowsOf(page)).toHaveCount(32);
    await expect(cellAt(page, WEDNESDAY, "7:00 AM")).toBeVisible();
    await expect(cellAt(page, WEDNESDAY, "10:30 PM")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Show (all|fewer) hours/ }),
    ).toHaveCount(0);
    return;
  }

  // An event from 2:00 to 4:00 PM is in the middle of 12:00 to 6:00 PM.
  await expect(rowsOf(page)).toHaveCount(12);
  await expect(cellAt(page, WEDNESDAY, "12:00 PM")).toBeVisible();
  await expect(cellAt(page, WEDNESDAY, "5:30 PM")).toBeVisible();
  await expect(cellAt(page, WEDNESDAY, "11:30 AM")).toHaveCount(0);
  await expect(cellAt(page, WEDNESDAY, "6:00 PM")).toHaveCount(0);
  await shot(page, testInfo, "find-a-time-window");

  // Show all hours opens every row in place, and Show fewer hours closes them.
  await click(page.getByRole("button", { name: "Show all hours" }));
  await expect(rowsOf(page)).toHaveCount(32);
  await expect(cellAt(page, WEDNESDAY, "7:00 AM")).toBeVisible();
  await click(page.getByRole("button", { name: "Show fewer hours" }));
  await expect(rowsOf(page)).toHaveCount(12);

  // A week without the event shows 5:00 to 11:00 PM.
  await click(page.getByRole("button", { name: "Next week" }));
  const nextWednesday = plusDays(NEXT_WEEK, 3);
  await expect(rowsOf(page)).toHaveCount(12);
  await expect(cellAt(page, nextWednesday, "5:00 PM")).toBeVisible();
  await expect(cellAt(page, nextWednesday, "10:30 PM")).toBeVisible();
  await expect(cellAt(page, nextWednesday, "4:30 PM")).toHaveCount(0);
  // Leave the form at its top: scrolled down, the fixed app bar can sit over
  // the start time field, and the accessibility check at the end of the test
  // would measure it half covered.
  await page.evaluate(() => window.scrollTo(0, 0));
});

test("Confirm changing who can sign up updates the heat map in place", async ({
  context,
  page,
  browser,
  baseURL,
}, testInfo) => {
  // Two members of one account type, one busy on Wednesday from 1:00 to 2:00
  // PM, and a third connected member with another account type, so the whole
  // chapter's count is never "of 2".
  const audience = await makeAccountTypeAudience(2);
  const [busy, free] = audience.people;
  const [outsider] = (await makeAccountTypeAudience(1)).people;
  for (const [person, from, to] of [
    [busy, "13:00", "14:00"],
    [free, "09:00", "10:00"],
    [outsider, "09:00", "10:00"],
  ] as const) {
    await setGoogle(person.address, [
      personal(person.address, WEDNESDAY, from, to, "Dentist visit"),
    ]);
    await connect(person.userId, person.address);
    await usesHq(browser, baseURL, person);
  }

  await signIn(context, SEEDED.exec);
  // HQ reads a member's busy times just after the request that made it
  // (usesHq), and until it has, a connected member counts as free. Wait on the
  // Free time page, which shows the same counts, until it has read them, so the
  // form's map below is built from them from the start.
  await expect(async () => {
    await page.goto(`/free-time?accountTypes=${audience.typeId}&week=${WEEK}`);
    await expect(
      page.getByRole("cell", {
        name: `${cellLabel(WEDNESDAY, "1:00 PM")}: 1 of 2 free`,
      }),
    ).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });

  await openFindATime(page);
  const cell = cellAt(page, WEDNESDAY, "1:00 PM");
  await expect(cell).toContainText(/\d+ of \d+ free/);
  await expect(cell).not.toContainText("of 2 free");

  // A mark that survives only while the page isn't reloaded or replaced.
  await page.evaluate(() => {
    (window as unknown as { stays: boolean }).stays = true;
  });
  await choose(
    page
      .getByLabel("Who can sign up", { exact: true })
      .filter({ visible: true })
      .first(),
    "Only some people",
  );
  await pickAudience(page, audience.name);

  await expect(cellAt(page, WEDNESDAY, "1:00 PM", "1 of 2 free")).toBeVisible(
    LOAD,
  );
  await expect(cellAt(page, WEDNESDAY, "3:00 PM", "2 of 2 free")).toBeVisible(
    LOAD,
  );
  await expect(
    page.getByRole("tab", { name: "Find a time", selected: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { stays?: boolean }).stays),
  ).toBe(true);
  await shot(page, testInfo, "find-a-time-audience-changed");
});
