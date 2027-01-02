import { randomUUID } from "node:crypto";
import type {
  Browser,
  BrowserContext,
  BrowserContextOptions,
  Locator,
  Page,
} from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { expect as baseExpect, test } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { calendars } from "../../server/db/schema.ts";
import { createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { click, isPhone } from "./shell-helpers";
import { execMemberId } from "./events-helpers";
import { makeMember, tag } from "./roster-helpers";

// Helpers for the Events page's calendar views. Every test makes its own
// requirement (so its own calendar), events with a title only it uses, and
// its own member, so parallel tests never see each other's events. Events
// are in March 2030, far from today, and the page is opened with its view and
// date in the address (`/events?view=month&date=2030-03-01`).

// A busy machine renders these pages slowly (the server reads Google's fake and
// the database before the page settles), so every wait here is longer than
// Playwright's 5 seconds. A wait still ends the moment the page shows what it
// waits for, so a longer limit costs nothing when the machine is quiet.
const expect = baseExpect.configure({ timeout: 15_000 });

export const MONTH = "2030-03";

// The month a test puts its events in and opens by default. A spec that sets
// one in `beforeEach` (and puts it back in `afterEach`) gives every test a
// month of its own; the module is shared by the tests of one worker, which run
// one at a time.
let current = MONTH;
export const useMonth = (month: string) => {
  current = month;
};
export const testMonth = () => current;

export type CalendarEvent = {
  id: string;
  title: string;
  requirementName: string;
  requirementId: string;
  calendarId: string;
};

/** A requirement, with the calendar HQ makes for it. */
export async function makeCalendar(color = "blue") {
  const name = `Cal ${tag()}`;
  const made = await createRequirement(
    getDb(),
    { memberId: await execMemberId() },
    { name, kind: "hours", color },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const [calendar] = await getDb()
    .select({ id: calendars.id })
    .from(calendars)
    .where(eq(calendars.requirementId, made.data.id));
  return { name, requirementId: made.data.id as string, id: calendar!.id };
}

/** An event the executive board member makes on that calendar (a new one unless given). */
export async function makeCalendarEvent(
  over: Record<string, unknown> & {
    calendar?: Awaited<ReturnType<typeof makeCalendar>>;
  } = {},
): Promise<CalendarEvent> {
  const { calendar: given, ...rest } = over;
  const calendar = given ?? (await makeCalendar());
  const title = (rest.title as string | undefined) ?? `Event ${tag()}`;
  const made = await createEvent(
    getDb(),
    { memberId: await execMemberId() },
    {
      starts: `${current}-12T14:00`,
      ends: `${current}-12T16:00`,
      attendCredit: [{ requirementId: calendar.requirementId, credit: "1h" }],
      ...rest,
      title,
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  return {
    id: made.data.id,
    title,
    requirementName: calendar.name,
    requirementId: calendar.requirementId,
    calendarId: calendar.id,
  };
}

/**
 * Closes a browser context without ever throwing. A test that timed out has
 * already lost its context, and a failure to close it in a `finally` would hide
 * the real error behind a second one.
 */
export async function closeContext(context: BrowserContext | undefined) {
  await context?.close().catch(() => {});
}

/** A browser context signed in as that email, with one page; closed again if signing in fails. */
export async function signedInPage(
  browser: Browser,
  email: string,
  options?: BrowserContextOptions,
) {
  const context = await browser.newContext(options);
  try {
    await signIn(context, email);
    return { context, page: await context.newPage() };
  } catch (error) {
    await closeContext(context);
    throw error;
  }
}

export async function asNewMember(
  browser: Browser,
  lastName: string,
  options?: BrowserContextOptions,
) {
  const member = await makeMember({
    lastName: `${lastName}${randomUUID().slice(0, 4)}`,
    signIn: true,
  });
  return { member, ...(await signedInPage(browser, member.email, options)) };
}

/**
 * Clicks `target` once the page has hydrated it, then waits for `done`. A click
 * that lands before React has attached its handler does nothing, and clicking
 * again to make up for it can cancel the first click's navigation on a slow
 * machine, so this waits for the handler instead.
 */
export async function clickUntil(target: Locator, done: () => Promise<void>) {
  await clickReady(target);
  await done();
}

export async function clickReady(target: Locator) {
  await expect(target).toBeVisible();
  await expect
    .poll(
      () =>
        target.evaluate((el) =>
          Object.keys(el).some((key) => key.startsWith("__reactProps$")),
        ),
      { message: "the page has hydrated the control" },
    )
    .toBe(true);
  await click(target);
}

/**
 * Unticks a calendar's checkbox once the page has hydrated it, and waits for it
 * to show unticked. The box's state is optimistic, so it shows at once; a click
 * that didn't take is a bug to see, not one to click again.
 */
export async function untick(checkbox: Locator) {
  await expect(checkbox).toBeChecked();
  await clickReady(checkbox);
  await expect(checkbox).not.toBeChecked();
}

export const open = (page: Page, view: string, date = `${current}-01`) =>
  page.goto(`/events?view=${view}&date=${date}`);

/** The calendar: toolbar, chips, the "Showing N of M calendars." line and the view; not desktop's column beside it. */
export const main = (page: Page) =>
  page.getByRole("region", { name: "Calendar" });

/** The period's heading in the toolbar (or the phone header row). */
export const period = (page: Page) =>
  main(page).getByRole("heading", { level: 2 });

/** The filters sidebar on the left of the calendar: a computer's version of the Filter panel. */
export const filtersSidebar = (page: Page) =>
  page.getByRole("complementary", { name: "Filters" });

/** The button that opens the Filter panel: "Filter" (and its count) or, on phones, "View and filter". On a computer wide enough for the filters sidebar there is none; the sidebar's hide button ("Show filters", "Hide filters") stands in. */
export const filterButton = (page: Page) =>
  page.getByRole("button", {
    name: isPhone(page) ? /^View and filter/ : /^Filter/,
  });

/** True while the filters sidebar is on the page, so there is no Filter button. */
export const sidebarShowing = (page: Page) => filtersSidebar(page).isVisible();

/**
 * Where the filters are reached: the Filter button, or the filters sidebar on a
 * computer that holds it. Use it to wait for the page's filters to be there.
 */
export const filterEntry = (page: Page) =>
  filtersSidebar(page).or(filterButton(page));

/**
 * The count of filters that are on, as the Filter button names it ("Filter 2",
 * "View and filter, 2 on"). The filters sidebar has no counter while it shows
 * (its ticked and unticked rows are the count), so there the sidebar is only
 * checked to be showing; the test's own checks of the chip, the address and the
 * calendar cover what is on.
 */
export async function expectFilterCount(
  page: Page,
  count: number,
  options?: { timeout?: number },
) {
  await expect(filterEntry(page)).toBeVisible(options);
  if (!isPhone(page) && (await sidebarShowing(page))) {
    await expect(filtersSidebar(page)).toBeVisible(options);
    return;
  }
  const on = count === 0;
  await expect(filterButton(page)).toHaveAccessibleName(
    isPhone(page)
      ? on
        ? "View and filter"
        : `View and filter, ${count} on`
      : on
        ? "Filter"
        : `Filter ${count}`,
    options,
  );
}

/**
 * The Filter panel: the filters sidebar where the window holds it (it is
 * already open, so nothing is clicked), otherwise a popover on tablets or a
 * sheet on phones behind the Filter button.
 */
export async function openFilter(page: Page): Promise<Locator> {
  // Until the page has drawn either, "the sidebar isn't showing" is not yet true.
  await expect(filterEntry(page)).toBeVisible();
  if (!isPhone(page) && (await sidebarShowing(page))) {
    const sidebar = filtersSidebar(page);
    await expect(sidebar).toBeVisible();
    return sidebar;
  }
  const panel = page.getByRole("dialog", {
    name: isPhone(page) ? "View and filter" : /^Filter/,
  });
  await clickReady(filterButton(page));
  await expect(panel).toBeVisible();
  return panel;
}

/** Closes the popover or sheet; the filters sidebar stays open, so nothing happens there. */
export async function closeFilter(page: Page) {
  if (!isPhone(page) && (await sidebarShowing(page))) return;
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

// Months handed out so far by this worker. Each worker counts up through a
// block of months of its own, so no two tests of a run share a month. A run has
// its own throwaway database, so nothing from an earlier run is in the way. A
// block is 360 months (30 years from 2040): one worker running this spec ten
// times over asks for about 330, and a worker started again after a failure
// has a new index, so it never reuses a block.
let handedOut = 0;
const MONTHS_PER_WORKER = 360;

/**
 * A month (yyyy-mm) no other test of this run puts events in. Every test shares
 * one database and a month cell shows only three events before "N more", so a
 * test that finds its event as a button in a month cell or a row in a day's
 * list needs a month that is empty but for its own events.
 */
export function ownMonth() {
  const n = test.info().workerIndex * MONTHS_PER_WORKER + handedOut++;
  const year = 2040 + Math.floor(n / 12);
  return `${year}-${String((n % 12) + 1).padStart(2, "0")}`;
}

/** The label a month cell starts with for a day, such as "Sat, Mar 16". */
export function dayLabel(month: string, day: number) {
  return new Date(
    `${month}-${String(day).padStart(2, "0")}T12:00:00Z`,
  ).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** The view switch: radios on tablet and desktop, menu radio items in the phone sheet. */
export async function chooseView(page: Page, view: string) {
  // Picking a view saves it with a POST to /api/events/view; leaving before it lands loses the choice.
  const saved = () =>
    page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/api/events/view",
    );
  if (isPhone(page)) {
    const panel = await openFilter(page);
    const landed = saved();
    await clickReady(
      panel.getByRole("menuitemradio", { name: view, exact: true }),
    );
    await landed;
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } else {
    const radio = page
      .getByRole("radiogroup", { name: "View" })
      .getByRole("radio", { name: view, exact: true });
    const landed = saved();
    await clickReady(radio);
    await landed;
    await expect(radio).toBeChecked();
  }
}

/** The view that's showing now, once the page has settled on one. */
export async function currentView(page: Page): Promise<string> {
  const names = isPhone(page)
    ? ["List", "Day", "Month"]
    : ["List", "Day", "Week", "Month"];
  const panel = isPhone(page) ? await openFilter(page) : undefined;
  const checked = (name: string) =>
    panel
      ? panel.getByRole("menuitemradio", { name, exact: true, checked: true })
      : page
          .getByRole("radiogroup", { name: "View" })
          .getByRole("radio", { name, exact: true, checked: true });
  let found = "none";
  try {
    await expect
      .poll(
        async () => {
          for (const name of names) {
            if ((await checked(name).count()) > 0) return (found = name);
          }
          return "none";
        },
        { message: "a view is chosen" },
      )
      .not.toBe("none");
  } finally {
    if (panel) await closeFilter(page);
  }
  return found;
}

export type Show = "All events" | "Your sign-ups" | "Fits your free time";

export async function chooseShow(page: Page, show: Show) {
  const panel = await openFilter(page);
  const item = panel.getByRole("menuitemradio", {
    name: new RegExp(`^${show}`),
  });
  await click(item);
  await closeFilter(page);
}

export const showChip = (page: Page, show: Show) =>
  page.getByRole("button", { name: `Remove filter: ${show}` });

// The hour grid of Day and Week, and a day too crowded for it, which gets
// wider and scrolls sideways inside its box.

/** An event's block in Day or Week: a link on a phone, a button on larger screens. */
export const gridBlock = (page: Page, title: string) =>
  main(page).getByRole(isPhone(page) ? "link" : "button", {
    name: new RegExp(title),
  });

/** The box around part of the grid that scrolls one way. Null when nothing does. */
export async function scrollerOf(part: Locator, axis: "x" | "y") {
  const handle = await part.evaluateHandle((el, axis) => {
    for (
      let box = el.parentElement;
      box && box !== document.body;
      box = box.parentElement
    ) {
      const style = getComputedStyle(box);
      const [overflow, over] =
        axis === "x"
          ? [style.overflowX, box.scrollWidth - box.clientWidth]
          : [style.overflowY, box.scrollHeight - box.clientHeight];
      if ((overflow === "auto" || overflow === "scroll") && over > 1) {
        return box;
      }
    }
    return null;
  }, axis);
  return handle.asElement();
}

/**
 * The 9 AM label in the hours column of the grid on the screen, not of one
 * waiting off screen for a swipe. An event's own time can read 9 AM too, so the
 * label is told apart by its column, which holds one for each hour.
 */
export const hourLabel = (page: Page) =>
  main(page)
    .getByText("9 AM", { exact: true })
    .locator(
      "xpath=self::span[count(../*)=24 and not(ancestor-or-self::*[@inert])]",
    );

/** Where the hours end on the right. */
export async function hoursRight(page: Page) {
  const box = (await hourLabel(page).boundingBox())!;
  return box.x + box.width;
}

export async function leftmost(blocks: Locator) {
  const all = await blocks.all();
  const boxes = await Promise.all(all.map((b) => b.boundingBox()));
  const xs = boxes.map((b) => b!.x);
  const at = xs.indexOf(Math.min(...xs));
  return all[at]!;
}

/** The day's column in Day or Week that a block is in, with its line per hour. */
const dayColumnOf = (block: Locator) =>
  block.locator("xpath=ancestor::div[count(span[@aria-hidden])>=24][1]");

/**
 * The crowded day is in view from its start: its column begins beside the hours.
 * It isn't judged by an event's place, since another test's event on that day
 * can sit before the crowd.
 */
export async function expectAtDayStart(
  page: Page,
  blocks: Locator,
  message: string,
) {
  await expect
    .poll(
      async () => {
        const column = (await dayColumnOf(blocks.first()).boundingBox())!;
        const gap = column.x - (await hoursRight(page));
        // The label's own space from the grid.
        return gap > 0 && gap <= 10 ? "beside the hours" : `${gap}px away`;
      },
      { message },
    )
    .toBe("beside the hours");
}
