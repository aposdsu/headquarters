// Helpers for the notification specs (the bell and the notifications page). Each
// test makes its own member and sends its own notifications through
// sendNotification, so parallel tests never share anything.
//
// Assumed markup (the tests find things by role and visible text):
// - a notification is a listitem inside <main> with its sentence in it;
//   a day heading ("Today") is text on its own;
// - the kind icon is the row's first <svg>; an announcement's icon colour is
//   that svg's computed `color`;
// - "new" (the dot and the accent-muted background) shows as a different
//   background colour from a read row's, measured where the row is drawn.
import { randomUUID } from "node:crypto";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { accounts, members } from "../../server/db/schema.ts";
import { markNotificationsRead } from "../../server/actions/notifications.ts";
import { fromWallClock } from "../../server/events.ts";
import {
  sendNotification,
  type NewNotification,
} from "../../server/notifications/send.ts";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { isPhone } from "./shell-helpers";

export const TZ = "America/Los_Angeles";
export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;
export const END_MESSAGE = "That's everything from the last 12 months.";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A member with a sign-in, unique to the test. */
export async function makeMember() {
  const tag = randomUUID().slice(0, 8);
  const email = `notif-${tag}@example.test`;
  const userId = `user-notif-${tag}`;
  const db = getDb();
  await db.insert(accounts).values({ id: userId, name: `Nia ${tag}`, email });
  const [m] = await db
    .insert(members)
    .values({ firstName: "Nia", lastName: tag, email, accountId: userId })
    .returning({ id: members.id });
  return { email, memberId: m.id };
}
export type Member = Awaited<ReturnType<typeof makeMember>>;

type Options = Partial<Omit<NewNotification, "text">> & {
  /** The whole sentence as plain text (one part, nothing bold). */
  text?: string;
  /** How long ago it arrived. */
  ago?: number;
};

/** Sends one notification to the member and returns its id. */
export async function note(
  member: Member,
  {
    text = `Something happened ${randomUUID().slice(0, 6)}.`,
    ago,
    ...rest
  }: Options = {},
): Promise<string> {
  const { id } = await sendNotification(getDb(), {
    key: `notif-${randomUUID()}`,
    memberId: member.memberId,
    category: "events",
    kind: "spot-opened",
    icon: "clock",
    text: [{ text }],
    href: "/settings",
    ...(ago === undefined ? {} : { createdAt: new Date(Date.now() - ago) }),
    ...rest,
  });
  return id;
}

/** `count` notifications "Item 001." ... newest first (001 is the newest). */
export async function noteMany(
  member: Member,
  count: number,
  extra: Options = {},
) {
  const ids: string[] = [];
  for (let from = 1; from <= count; from += 15) {
    const batch = Array.from(
      { length: Math.min(15, count - from + 1) },
      (_, i) => from + i,
    );
    ids.push(
      ...(await Promise.all(
        batch.map((n) =>
          note(member, {
            ...extra,
            text: `Item ${String(n).padStart(3, "0")}.`,
            ago: n * 60_000,
          }),
        ),
      )),
    );
  }
  return ids;
}

/** Marks the notifications read the way the page does, so they predate "new". */
export async function markRead(member: Member, ids: string[]) {
  const result = await markNotificationsRead(
    getDb(),
    { memberId: member.memberId },
    { ids },
  );
  if (!result.ok) throw new Error(`markNotificationsRead: ${result.error}`);
  await sleep(40);
}

/** Which of these notifications are read, by id. */
export async function readStates(
  ids: string[],
): Promise<Record<string, boolean>> {
  const { rows } = await getDb().$client.query(
    "select id, read_at is not null as read from notifications where id = any($1::uuid[])",
    [ids],
  );
  return Object.fromEntries(
    rows.map((r: { id: string; read: boolean }) => [r.id, r.read]),
  );
}

// --- time, in the chapter's time zone -----------------------------------------------

const part = (d: Date, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...opts }).format(d);

/** yyyy-mm-dd in the chapter's time zone. */
export const ymd = (d: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);

/** "Thu, Mar 18", the way HQ writes a day. */
export const dayLabel = (d: Date) =>
  part(d, { weekday: "short", month: "short", day: "numeric" });

/** Midday (chapter time) `days` days before today: safely inside that day. */
export function middayAgo(days: number): Date {
  const d = new Date(`${ymd(new Date())}T20:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d;
}

/**
 * `minutes` ago (under an hour), but never before today began in the chapter.
 * Just after midnight the times that would be yesterday's sit a few
 * milliseconds into today instead, a longer `minutes` still the earlier.
 */
export function earlierToday(minutes: number): Date {
  const midnight = fromWallClock(`${ymd(new Date())}T00:00`, TZ).getTime();
  return new Date(
    Math.max(Date.now() - minutes * 60_000, midnight + 60 - minutes),
  );
}

/** True when "2 hours ago" is still today in the chapter's time zone. */
export const twoHoursAgoIsToday = () =>
  Number(part(new Date(), { hour: "2-digit", hourCycle: "h23" })) >= 3;

/** True on Monday and Tuesday, when "2 days ago" may be last week. */
export const earlyInWeek = () =>
  ["Mon", "Tue"].includes(part(new Date(), { weekday: "short" }));

// --- the page --------------------------------------------------------------------

export async function openNotifications(page: Page) {
  await page.goto("/notifications");
  await expect(
    page.getByRole("heading", { name: "Notifications", level: 1 }),
  ).toBeVisible();
}

/**
 * Makes a member, seeds their notifications and opens the page, all on one day
 * in the chapter's time zone, so what was seeded as today's still shows under
 * "Today". If the day turned in between, does it once more.
 */
export async function openSeededToday(
  context: BrowserContext,
  page: Page,
  seed: (member: Member) => Promise<void>,
) {
  const attempt = async () => {
    const day = ymd(new Date());
    const member = await makeMember();
    await seed(member);
    await signIn(context, member.email);
    await openNotifications(page);
    return ymd(new Date()) === day;
  };
  if (!(await attempt())) await attempt();
}

/** The bell: a link to /notifications, named "Notifications" or "Notifications, 3 new". */
export const bell = (page: Page) =>
  page.getByRole("link", { name: /^Notifications(,|$)/ }).first();

export const bellName = (page: Page) => bell(page).getAttribute("aria-label");

export const main = (page: Page) => page.getByRole("main");

/** Every notification row in the list, or the ones holding this text. */
export const rows = (page: Page, text?: string | RegExp) => {
  const all = main(page).getByRole("listitem");
  return text === undefined ? all : all.filter({ hasText: text });
};

export const row = (page: Page, text: string | RegExp) =>
  rows(page, text).first();

export const itemRows = (page: Page) => rows(page, /Item \d{3}\./);

/** The texts of the rows, top to bottom. */
export const itemTexts = async (page: Page) =>
  (await itemRows(page).allInnerTexts()).map(
    (t) => /Item \d{3}\./.exec(t)?.[0] ?? t,
  );

/** The background a person sees behind the row: the first painted one at its middle. */
export function paintedBackground(target: Locator): Promise<string> {
  return target.evaluate((el) => {
    const box = el.getBoundingClientRect();
    let node: Element | null = document.elementFromPoint(
      box.left + 8,
      box.top + box.height / 2,
    );
    while (node) {
      const bg = getComputedStyle(node).backgroundColor;
      if (bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") return bg;
      node = node.parentElement;
    }
    return "none";
  });
}

/** The colour of the row's kind icon (its first svg). */
export const iconColor = (target: Locator) =>
  target
    .locator("svg")
    .first()
    .evaluate((svg) => getComputedStyle(svg).color);

/** Scrolls the list down until its very end shows, loading batches as it goes. */
export async function scrollToEnd(page: Page) {
  const end = page.getByText(END_MESSAGE);
  for (let i = 0; i < 30 && !(await end.isVisible()); i++) {
    await rows(page).last().scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
  }
  await expect(end).toBeVisible();
  await end.scrollIntoViewIfNeeded();
}

/** Asks the open page to check for new notifications now, the way coming back to it does. */
export async function comeBack(page: Page) {
  await page.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
  });
}

/**
 * Makes the page believe it is in a background tab (hidden, no focus) until
 * `showPage` is called. Call before page.goto.
 */
export async function startInBackground(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __hidden: boolean };
    w.__hidden = true;
    Object.defineProperty(document, "visibilityState", {
      get: () => (w.__hidden ? "hidden" : "visible"),
    });
    Object.defineProperty(document, "hidden", { get: () => w.__hidden });
    document.hasFocus = () => !w.__hidden;
  });
}

export async function showPage(page: Page) {
  await page.evaluate(() => {
    (window as unknown as { __hidden: boolean }).__hidden = false;
  });
  await comeBack(page);
}

// --- the filter panel --------------------------------------------------------------

export const filterButton = (page: Page, name: string | RegExp = /^Filter/) =>
  page.getByRole("button", { name });

export async function openFilter(page: Page) {
  await filterButton(page).click();
  if (isPhone(page))
    await expect(
      page.getByRole("dialog", { name: "Filter notifications" }),
    ).toBeVisible();
}

/** Applies the panel's choices: the sheet's "Show N notifications" on a phone, Escape elsewhere. */
export async function closeFilter(page: Page) {
  if (isPhone(page))
    await page
      .getByRole("button", { name: /^Show \d+ notifications?$/ })
      .click();
  else await page.keyboard.press("Escape");
}

export const kindBox = (page: Page, name: string) =>
  page.getByRole("checkbox", { name: new RegExp(`^${name}`) });

/** Chooses a day in a Date picker: its field ("From" or "To"), then the day's button. */
export async function pickDate(page: Page, field: "From" | "To", day: Date) {
  await page.getByRole("button", { name: new RegExp(`^${field}`) }).click();
  const button = page.getByRole("button", { name: dayLabel(day), exact: true });
  if (!(await button.isVisible()))
    await page.getByRole("button", { name: "Previous month" }).click();
  await button.click();
}
