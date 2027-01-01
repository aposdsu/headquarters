// Set-up shared by the Events to close and Approvals specs. Not a test file.
//
// SHARED STATE: every test makes its own members and events, with a tag in each
// title. Someone who can close every event also sees every other test's events, so
// a test with such a member finds its own rows by tag and never counts.
//
// Closed and approved states are written straight into the events row
// (closed_at, closed_by_member_id, close_approved_at), because they are the
// state the lists read.
import { randomUUID } from "node:crypto";
import type { Browser, Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  eventChairs,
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
import { THIS_TERM, makeMember } from "./roster-helpers";
import { execMemberId } from "./events-helpers";

export const tag = () => randomUUID().slice(0, 6);
export const DAY = 24 * 60 * 60_000;
export const MAIN = (page: Page) => page.getByRole("main");

export type Who = { id: string; email: string; lastName: string };

export async function person(lastName: string): Promise<Who> {
  const m = await makeMember({ lastName, signIn: true });
  return { id: m.id, email: m.email, lastName };
}

/** Gives a member exactly these permissions, this term, and nothing else. */
export async function givePermissions(memberId: string, ...names: string[]) {
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Closer ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values(names.map((permission) => ({ roleId: role!.id, permission })));
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId });
}

/** Gives a member the permission "Close events" and nothing else, this term. */
export const giveCloseEvents = (memberId: string) =>
  givePermissions(memberId, "close-events");

/** A member with a sign-in and exactly these permissions. */
export async function withPermissions(
  lastName: string,
  ...names: string[]
): Promise<Who> {
  const who = await person(lastName);
  if (names.length) await givePermissions(who.id, ...names);
  return who;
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
export async function makeEvent(input: {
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

/** Writes the closed state the lists read, and returns when it says it closed. */
export async function close(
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

export async function reopen(eventId: string) {
  await getDb()
    .update(events)
    .set({ closedAt: null, closedByMemberId: null, closeApprovedAt: null })
    .where(eq(events.id, eventId));
}

/** A new signed-in page for this member, at `path`. */
export async function openAs(browser: Browser, who: Who, path: string) {
  const context = await browser.newContext();
  await signIn(context, who.email);
  const page = await context.newPage();
  await page.goto(path);
  return page;
}

/** The Tasks page, once its Events to close section is there. */
export async function tasksAs(browser: Browser, who: Who) {
  const page = await openAs(browser, who, "/tasks");
  await expect(
    page.getByRole("heading", { name: /^Events to close/ }),
  ).toBeVisible();
  return page;
}

/** The ids of the given events in the order the page lists them (one entry per event). */
export async function order(
  page: Page,
  ids: string[],
  scope: (page: Page) => Locator = MAIN,
) {
  const hrefs = await scope(page)
    .getByRole("link")
    .evaluateAll((els) => els.map((el) => el.getAttribute("href") ?? ""));
  const seen: string[] = [];
  for (const href of hrefs) {
    const id = ids.find((i) => href.includes(i));
    if (id && !seen.includes(id)) seen.push(id);
  }
  return seen;
}

/**
 * The Events to close section of Requirements: the nearest box around its
 * heading that holds links. Tasks has a row per event too ("Close <event>"), so
 * its rows are found here and never by the whole page.
 */
export const eventsToClose = (page: Page) =>
  page
    .getByRole("heading", { name: /^Events to close/ })
    .locator("xpath=ancestor::*[.//a][1]");

/** An Events to close row: one link whose text holds the whole line. */
export const eventRow = (page: Page, title: string) =>
  eventsToClose(page).getByRole("link", { name: title }).first();

/** A row of an Approvals list: one link whose text holds the whole line, at every width. */
export const rowOf = (page: Page, title: string) =>
  MAIN(page).getByRole("link", { name: title }).first();

export const day = (d: Date, timeZone: string) =>
  d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone,
  });
