import { randomUUID } from "node:crypto";
import type { Browser, Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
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

export const MONTH = "2030-03";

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
      starts: `${MONTH}-12T14:00`,
      ends: `${MONTH}-12T16:00`,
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

export async function asNewMember(browser: Browser, lastName: string) {
  const member = await makeMember({
    lastName: `${lastName}${randomUUID().slice(0, 4)}`,
    signIn: true,
  });
  const context = await browser.newContext();
  await signIn(context, member.email);
  return { member, context, page: await context.newPage() };
}

export const open = (page: Page, view: string, date = `${MONTH}-01`) =>
  page.goto(`/events?view=${view}&date=${date}`);

/** The calendar: toolbar, chips, the "Showing N of M calendars." line and the view; not desktop's column beside it. */
export const main = (page: Page) =>
  page.getByRole("region", { name: "Calendar" });

/** The period's heading in the toolbar (or the phone header row). */
export const period = (page: Page) =>
  main(page).getByRole("heading", { level: 2 });

/** The button that opens the Filter panel: "Filter" (and its count) or, on phones, "View and filter". */
export const filterButton = (page: Page) =>
  page.getByRole("button", {
    name: isPhone(page) ? /^View and filter/ : /^Filter/,
  });

/** The Filter panel: a popover on tablet and desktop, a sheet on phones. */
export async function openFilter(page: Page): Promise<Locator> {
  await click(filterButton(page));
  const panel = page.getByRole("dialog", {
    name: isPhone(page) ? "View and filter" : /^Filter/,
  });
  await expect(panel).toBeVisible();
  return panel;
}

export async function closeFilter(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** The view switch: radios on tablet and desktop, menu radio items in the phone sheet. */
export async function chooseView(page: Page, view: string) {
  if (isPhone(page)) {
    const panel = await openFilter(page);
    await click(panel.getByRole("menuitemradio", { name: view, exact: true }));
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } else {
    await click(
      page
        .getByRole("radiogroup", { name: "View" })
        .getByRole("radio", { name: view, exact: true }),
    );
  }
}

/** The view that's showing now. */
export async function currentView(page: Page): Promise<string> {
  const names = isPhone(page)
    ? ["List", "Day", "Month"]
    : ["List", "Day", "Week", "Month"];
  if (isPhone(page)) {
    const panel = await openFilter(page);
    for (const name of names) {
      const item = panel.getByRole("menuitemradio", { name, exact: true });
      if ((await item.getAttribute("aria-checked")) === "true") {
        await closeFilter(page);
        return name;
      }
    }
    await closeFilter(page);
    return "none";
  }
  for (const name of names) {
    const radio = page
      .getByRole("radiogroup", { name: "View" })
      .getByRole("radio", { name, exact: true });
    if (await radio.isChecked()) return name;
  }
  return "none";
}

export type Show = "All events" | "Your sign-ups" | "Fits your free time";

export async function chooseShow(page: Page, show: Show) {
  const panel = await openFilter(page);
  await click(
    panel.getByRole("menuitemradio", {
      name: new RegExp(`^${show}`),
    }),
  );
  await closeFilter(page);
}

export const showChip = (page: Page, show: Show) =>
  page.getByRole("button", { name: `Remove filter: ${show}` });
