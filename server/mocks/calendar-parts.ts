import { randomBytes } from "node:crypto";
import { TZDate } from "@date-fns/tz";
import { and, count, eq, lt, sql } from "drizzle-orm";
import { now } from "../clock.ts";
import tooFast from "./answers/calendar/error-403-too-fast-for-user.json";
import tooFastForAll from "./answers/calendar/error-403-too-fast.json";
import { json } from "./failures.ts";
import { kept, type Store } from "./store.ts";

// What the two mocks of Google Calendar share: members' own calendars and the
// chapter's.

export const ZONE = "America/Los_Angeles";
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
export const MOST_EVENTS = 2_500;
const MOST_A_MINUTE = 600;
const MOST_A_MINUTE_FOR_ALL = 10_000;
/** Google's rule for an event's ID: the letters a to v and digits. */
export const EVENT_ID = /^[a-v0-9]{5,1024}$/;
export const PAGE = "made-up-page-";

export type Weekly = {
  title: string;
  /** 0 is Sunday. */
  day: number;
  /** Hours and minutes, or a whole day without them. */
  from?: [number, number];
  to?: [number, number];
  /** Doesn't make them busy. */
  free?: true;
  declined?: true;
};
export type When = { date?: string; dateTime?: string; timeZone?: string };
export type Event = {
  id: string;
  status: "confirmed" | "cancelled";
  summary?: string;
  description?: string;
  location?: string;
  start: When;
  end: When;
  transparency?: "transparent";
  attendees?: object[];
};

/** Everything that happens each week on a calendar, between two times. */
export function weeklyEvents(weekly: Weekly[], from: Date, to: Date): Event[] {
  const found: Event[] = [];
  const first = new TZDate(from.getTime() - DAY_MS, ZONE);
  for (let n = 0; ; n++) {
    const at = (days: number, [h, m]: [number, number] = [0, 0]) =>
      new TZDate(
        first.getFullYear(),
        first.getMonth(),
        first.getDate() + n + days,
        h,
        m,
        0,
        ZONE,
      );
    const day = at(0);
    if (day >= to) return found;
    for (const [i, one] of weekly.entries()) {
      if (one.day !== day.getDay()) continue;
      const when = (time: Date): When =>
        one.from
          ? { dateTime: new Date(time.getTime()).toISOString(), timeZone: ZONE }
          : { date: dateOf(time) };
      found.push({
        id: `madeup${i}${dateOf(day).replaceAll("-", "")}`,
        status: "confirmed",
        summary: one.title,
        start: when(at(0, one.from)),
        end: when(one.to ? at(0, one.to) : at(1)),
        ...(one.free && { transparency: "transparent" }),
        ...(one.declined && {
          attendees: [{ self: true, responseStatus: "declined" }],
        }),
      });
    }
  }
}

const dateOf = (time: Date) => {
  const day = new TZDate(time.getTime(), ZONE);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
};

/** When it is, as a time in milliseconds, or NaN. */
export function timeOf(when: When | undefined): number {
  if (when?.dateTime) return Date.parse(when.dateTime);
  const [, y, m, d] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(when?.date ?? "") ?? [];
  return y ? new TZDate(+y, +m! - 1, +d!, 0, 0, 0, ZONE).getTime() : NaN;
}

/** Google's answer for a bad request, with a reason of its own. */
export const refuse = (reason: string, message: string) =>
  json(400, {
    error: {
      errors: [{ domain: "global", reason, message }],
      code: 400,
      message,
    },
  });

/** Counts an account's calls to one of HQ's two projects, and answers which limit each is over. */
export const createSpeedLimit =
  (store: Store, kind: string) => async (email: string) => {
    const db = await store.tables();
    const at = now();
    await db
      .delete(kept)
      .where(
        and(
          eq(kept.kind, kind),
          lt(kept.at, new Date(at.getTime() - MINUTE_MS)),
        ),
      );
    const theirs = sql`${kept.data}->>'email' = ${email}`;
    const [row] = await db
      .select({
        all: count(),
        theirs: sql<number>`(count(*) filter (where ${theirs}))::int`,
      })
      .from(kept)
      .where(eq(kept.kind, kind));
    if (row!.theirs >= MOST_A_MINUTE) return tooFast;
    if (row!.all >= MOST_A_MINUTE_FOR_ALL) return tooFastForAll;
    await store.keep(kind, randomBytes(8).toString("hex"), at, { email });
    return null;
  };

/** One page of a list, and where the next starts. */
export function pageOf<T>(
  all: T[],
  query: URLSearchParams,
  most: number,
  usual: number,
): { items: T[]; nextPageToken?: string } {
  const from = Number(query.get("pageToken")?.slice(PAGE.length) ?? 0);
  const size = Math.min(Number(query.get("maxResults") ?? usual), most);
  return {
    items: all.slice(from, from + size),
    ...(all.length > from + size && {
      nextPageToken: `${PAGE}${from + size}`,
    }),
  };
}
