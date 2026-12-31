import { TZDate } from "@date-fns/tz";
import { and, asc, eq, isNotNull, like, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { sanitizeRichText } from "../lib/rich-text.ts";
import { appName, getChapterSettings } from "./chapter-settings.ts";
import { chapterToday, formatChapterTime } from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { calendars, subscribedCalendarEvents } from "./db/schema.ts";
import { isOn } from "./features/check.ts";
import {
  GoogleRequestFailed,
  googleRequest,
  type GoogleDeps,
} from "./google/client.ts";
import { googleUrl } from "./google/urls.ts";
import type { DailyTask } from "./jobs/handlers.ts";
import {
  deliverSoon,
  queuedWorkIn,
  queueSideEffect,
  type Handler,
} from "./jobs/outbox.ts";
import { outsideFetch } from "./mocks/outside.ts";
import { sendNotificationToMembers } from "./notifications/send.ts";
import { holdersOf } from "./permissions/last-admin.ts";

// Subscribed calendars: Google calendars someone else owns, which HQ only
// reads, as its calendar account. HQ keeps a copy of their events, so no page
// ever waits on Google, and never writes to them.

export const SUBSCRIBED_READ_KIND = "subscribed-calendar-read";

const API = "https://www.googleapis.com/calendar/v3";
const DAY_MS = 24 * 60 * 60 * 1000;
const PAST_DAYS = 30;
const AHEAD_MONTHS = 6;
/** A copy older than this is read again when someone opens Events. */
const STALE_MS = 15 * 60 * 1000;
const TIMEOUT_MS = 8_000;

const When = z.object({
  date: z.string().optional(),
  dateTime: z.string().optional(),
});
const TheirEvent = z.object({
  id: z.string().min(1),
  status: z.string().optional(),
  summary: z.string().optional(),
  location: z.string().optional(),
  description: z.string().optional(),
  htmlLink: z.string().optional(),
  start: When.optional(),
  end: When.optional(),
});
type TheirEvent = z.infer<typeof TheirEvent>;
const Page = z.object({
  summary: z.string().optional(),
  items: z.array(TheirEvent).default([]),
  nextPageToken: z.string().optional(),
  nextSyncToken: z.string().optional(),
});

// A 403 for one of these says nothing about whether the calendar is shared.
const NOT_ABOUT_SHARING = new Set([
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "quotaExceeded",
  "insufficientPermissions",
]);

/** Google saying HQ's account can't see the calendar. */
export function cannotSee(error: unknown): boolean {
  if (!(error instanceof GoogleRequestFailed)) return false;
  if (error.status === 404) return true;
  return error.status === 403 && !NOT_ABOUT_SHARING.has(error.reason ?? "");
}

/** The end of the window HQ keeps: six months from `at`. */
export function sixMonthsFrom(at: Date): Date {
  const end = new Date(at);
  end.setUTCMonth(end.getUTCMonth() + AHEAD_MONTHS);
  return end;
}

/** Every page of one read of a calendar's events. */
export async function readTheirEvents(
  db: Database,
  googleId: string,
  query: Record<string, string>,
  deps: GoogleDeps,
) {
  const items: TheirEvent[] = [];
  let pageToken: string | undefined;
  for (;;) {
    const params = new URLSearchParams({
      ...query,
      // Each date of a repeating event, as Google works them out.
      singleEvents: "true",
      maxResults: "2500",
      ...(pageToken ? { pageToken } : {}),
    });
    const page: z.infer<typeof Page> = await googleRequest(
      {
        db,
        account: "calendar",
        url: googleUrl(
          `${API}/calendars/${encodeURIComponent(googleId)}/events?${params}`,
          deps.env,
        ),
        schema: Page,
      },
      { timeoutMs: TIMEOUT_MS, ...deps },
    );
    items.push(...page.items);
    pageToken = page.nextPageToken;
    if (!pageToken) {
      return { name: page.summary, items, syncToken: page.nextSyncToken };
    }
  }
}

/**
 * Whether anyone can open the calendar in Google, by asking for its public
 * iCal address. Null when Google doesn't say, so the last answer is kept.
 */
export async function isPublicCalendar(
  googleId: string,
  deps: GoogleDeps = {},
): Promise<boolean | null> {
  try {
    const response = await (deps.fetch ?? outsideFetch)(
      googleUrl(
        `https://calendar.google.com/calendar/ical/${encodeURIComponent(googleId)}/public/basic.ics`,
        deps.env,
      ),
      { signal: AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS) },
    );
    // Only the status matters.
    await response.body?.cancel();
    if (response.status === 200) return true;
    return response.status === 404 ? false : null;
  } catch {
    return null;
  }
}

export async function queueRead(
  tx: Database,
  calendarId: string,
  key: string,
  full = false,
): Promise<boolean> {
  return queueSideEffect(tx, {
    key: `${SUBSCRIBED_READ_KIND}:${calendarId}:${key}`,
    kind: SUBSCRIBED_READ_KIND,
    payload: { calendarId, full },
  });
}

/**
 * Queues a read of each of these calendars whose copy is over 15 minutes old,
 * once per quarter hour. One that can't be read waits for the daily sweep or
 * someone trying again. True when anything was queued.
 */
export async function queueStaleReads(
  db: Database,
  calendarIds: string[],
): Promise<boolean> {
  if (calendarIds.length === 0) return false;
  const stale = new Date(now().getTime() - STALE_MS);
  const rows = await db
    .select({
      id: calendars.id,
      readAt: calendars.readAt,
      failed: calendars.readFailedAt,
    })
    .from(calendars)
    .where(isNotNull(calendars.subscribedGoogleId));
  const quarter = Math.floor(now().getTime() / STALE_MS);
  let queued = false;
  for (const row of rows) {
    if (!calendarIds.includes(row.id) || row.failed) continue;
    if (row.readAt && row.readAt >= stale) continue;
    queued = (await queueRead(db, row.id, `stale:${quarter}`)) || queued;
  }
  return queued;
}

/** A Google time as HQ keeps it: an all-day date is the chapter's midnight. */
function instant(when: z.infer<typeof When> | undefined, timeZone: string) {
  if (when?.dateTime) return new Date(when.dateTime);
  if (!when?.date) return null;
  const [y, m, d] = when.date.split("-").map(Number);
  return new Date(new TZDate(y!, m! - 1, d!, timeZone).getTime());
}

/** Plain text keeps its lines; everything is cut down to HQ's rich text. */
function description(raw: string | undefined): string | null {
  if (!raw) return null;
  const html = /<[a-z][^>]*>/i.test(raw) ? raw : raw.replaceAll("\n", "<br>");
  return sanitizeRichText(html) || null;
}

function copyOf(
  calendarId: string,
  event: TheirEvent,
  window: { from: Date; to: Date },
  timeZone: string,
): typeof subscribedCalendarEvents.$inferInsert | null {
  if (event.status === "cancelled") return null;
  const startsAt = instant(event.start, timeZone);
  const endsAt = instant(event.end, timeZone);
  if (!startsAt || !endsAt) return null;
  if (endsAt <= window.from || startsAt >= window.to) return null;
  return {
    calendarId,
    googleEventId: event.id,
    title: event.summary ?? null,
    startsAt,
    endsAt,
    allDay: !event.start?.dateTime,
    location: event.location ?? null,
    description: description(event.description),
    htmlLink: event.htmlLink?.startsWith("https://") ? event.htmlLink : null,
  };
}

const Payload = z.object({
  calendarId: z.uuid(),
  full: z.boolean().default(false),
});

/**
 * Reads one calendar: only what changed since the last read, or all of it the
 * first time, once a day, and when Google's sync token has expired. A calendar
 * HQ is no longer let into is marked and its managers told; anything else is
 * thrown, so the outbox tries again.
 */
export function readSubscribedCalendar(deps: GoogleDeps = {}): Handler {
  return async ({ payload, db }) => {
    const { calendarId, full } = Payload.parse(payload);
    const [calendar] = await db
      .select()
      .from(calendars)
      .where(eq(calendars.id, calendarId));
    if (!calendar?.subscribedGoogleId) return; // removed from HQ
    const googleId = calendar.subscribedGoogleId;
    const at = now();
    const window = {
      from: new Date(at.getTime() - PAST_DAYS * DAY_MS),
      to: sixMonthsFrom(at),
    };
    const everything = {
      timeMin: window.from.toISOString(),
      timeMax: window.to.toISOString(),
    };
    const open = await isPublicCalendar(googleId, deps);
    let token = full ? null : calendar.syncToken;
    let answer: Awaited<ReturnType<typeof readTheirEvents>>;
    try {
      try {
        answer = await readTheirEvents(
          db,
          googleId,
          token ? { syncToken: token } : everything,
          deps,
        );
      } catch (error) {
        if (!(error instanceof GoogleRequestFailed && error.status === 410)) {
          throw error;
        }
        token = null;
        answer = await readTheirEvents(db, googleId, everything, deps);
      }
    } catch (error) {
      if (cannotSee(error)) {
        await markUnreadable(db, calendarId, open);
        return;
      }
      throw error;
    }

    const { timeZone } = await getChapterSettings(db);
    await db.transaction(async (tx) => {
      const [held] = await tx
        .select({ id: calendars.id })
        .from(calendars)
        .where(eq(calendars.id, calendarId))
        .for("update");
      if (!held) return;
      const mine = eq(subscribedCalendarEvents.calendarId, calendarId);
      if (!token) await tx.delete(subscribedCalendarEvents).where(mine);
      for (const event of answer.items) {
        const row = copyOf(calendarId, event, window, timeZone);
        if (row) {
          await tx
            .insert(subscribedCalendarEvents)
            .values(row)
            .onConflictDoUpdate({
              target: [
                subscribedCalendarEvents.calendarId,
                subscribedCalendarEvents.googleEventId,
              ],
              set: row,
            });
        } else if (token) {
          // Deleted, or moved out of the window. A whole repeating event
          // takes its dates with it.
          const id = event.id.replace(/[\\%_]/g, "\\$&");
          await tx
            .delete(subscribedCalendarEvents)
            .where(
              and(
                mine,
                or(
                  eq(subscribedCalendarEvents.googleEventId, event.id),
                  like(subscribedCalendarEvents.googleEventId, `${id}\\_%`),
                ),
              ),
            );
        }
      }
      await tx
        .delete(subscribedCalendarEvents)
        .where(and(mine, lt(subscribedCalendarEvents.endsAt, window.from)));
      await tx
        .update(calendars)
        .set({
          syncToken: answer.syncToken ?? null,
          readAt: at,
          readFailedAt: null,
          ...(answer.name ? { googleName: answer.name } : {}),
          ...(open === null ? {} : { subscribedPublic: open }),
        })
        .where(eq(calendars.id, calendarId));
    });
  };
}

/** Marks the calendar "Can't read" and tells its managers, once until it reads again. */
async function markUnreadable(
  db: Database,
  calendarId: string,
  open: boolean | null,
) {
  const settings = await getChapterSettings(db);
  const app = appName(settings);
  const { timeZone } = settings;
  const queued = await db.transaction(async (tx) => {
    const [calendar] = await tx
      .select()
      .from(calendars)
      .where(eq(calendars.id, calendarId))
      .for("update");
    if (!calendar) return false;
    const at = now();
    await tx
      .update(calendars)
      .set({
        // The latest try, so "Try again" can tell that it happened.
        readFailedAt: at,
        ...(open === null ? {} : { subscribedPublic: open }),
      })
      .where(eq(calendars.id, calendarId));
    if (calendar.readFailedAt) return false;
    const read = calendar.readAt
      ? formatChapterTime(calendar.readAt, timeZone, "EEE, MMM d")
      : null;
    await sendNotificationToMembers(
      tx,
      [...(await holdersOf(tx, "manage-calendars"))],
      {
        key: `calendar-unreadable:${calendarId}:${at.toISOString()}`,
        category: "system",
        kind: "calendar-unreadable",
        icon: "calendar-x",
        text: [
          { text: `${app} can't read ` },
          { text: calendar.name, bold: true },
          {
            text: read
              ? ` anymore. Members see its events as of ${read}.`
              : `. Its events show on Events once ${app} can read it.`,
          },
        ],
        href: `/settings/chapter/calendars/subscribed/${calendarId}`,
        email: {
          subject: `${app} can't read ${calendar.name}${read ? " anymore" : ""}`,
        },
      },
    );
    return queuedWorkIn(tx);
  });
  if (queued) await deliverSoon();
}

/** The daily sweep reads every subscribed calendar in full. */
export function readSubscribedCalendarsDaily(): DailyTask {
  return async ({ db, qstash }) => {
    if (!(await isOn(db, "subscribed-calendars", null))) return;
    const { timeZone } = await getChapterSettings(db);
    const today = chapterToday(timeZone);
    const rows = await db
      .select({ id: calendars.id })
      .from(calendars)
      .where(isNotNull(calendars.subscribedGoogleId));
    let queued = false;
    for (const { id } of rows) {
      queued = (await queueRead(db, id, `sweep:${today}`, true)) || queued;
    }
    if (queued) await deliverSoon(qstash);
  };
}

/** Every subscribed calendar, by name in HQ. */
export async function listSubscribedCalendars(db: Database) {
  return db
    .select()
    .from(calendars)
    .where(isNotNull(calendars.subscribedGoogleId))
    .orderBy(asc(sql`lower(${calendars.name})`));
}
