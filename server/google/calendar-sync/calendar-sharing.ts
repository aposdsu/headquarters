import { and, eq, gt, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  CALENDAR_KIND,
  CALENDAR_SHARING_KIND,
  isForEveryone,
  placeInGoogle,
} from "../../calendars.ts";
import { appName, getChapterSettings } from "../../chapter-settings.ts";
import { now } from "../../clock.ts";
import type { Database } from "../../db/index.ts";
import {
  calendars,
  events,
  googleCopyWrites,
  googleEventCopies,
  outbox,
} from "../../db/schema.ts";
import { type Step } from "../../jobs/outbox.ts";
import { GoogleConnectionBroken, GoogleUnavailable } from "../client.ts";
import {
  Anything,
  type Deps,
  WAITED,
  calendarUrl,
  eventUrl,
  googleEventId,
  isDown,
  isGone,
  remove,
  request,
  toThrow,
  wasDeleted,
} from "./google-api.ts";
import { copyOf, noteCopy, recordCopy, updatesTo } from "./event-copies.ts";
import { noteMissing, tellCalendarManagers } from "./missing-calendars.ts";

/** Anyone can see it, so its events' public links work outside the chapter. */
export const PUBLIC_RULE = { role: "reader", scope: { type: "default" } };

/** Google names the rule for "anyone" after its scope. */
export const makePrivate = (
  db: Database,
  deps: Deps,
  googleCalendarId: string,
) => remove(db, deps, calendarUrl(googleCalendarId, "/acl/default"));

const AclPage = z.object({
  items: z
    .array(z.object({ scope: z.object({ type: z.string() }) }))
    .default([]),
  nextPageToken: z.string().optional(),
});

/** Whether Google lets anyone read the calendar. */
export async function isPublicInGoogle(
  db: Database,
  deps: Deps,
  googleCalendarId: string,
): Promise<boolean> {
  let pageToken: string | undefined;
  do {
    const query = new URLSearchParams({
      maxResults: "250",
      ...(pageToken ? { pageToken } : {}),
    });
    const page = await request(
      db,
      deps,
      calendarUrl(googleCalendarId, `/acl?${query}`),
      AclPage,
    );
    if (page.items.some((rule) => rule.scope.type === "default")) return true;
    pageToken = page.nextPageToken;
  } while (pageToken);
  return false;
}

/**
 * Whether anyone can read this calendar, or soon can: HQ's record and Google's
 * can differ while one is opening or closing, and either is enough. One that's
 * gone from Google can't be read.
 */
export async function isOpen(
  db: Database,
  deps: Deps,
  googleCalendarId: string,
): Promise<boolean> {
  const [own] = await db
    .select({ id: calendars.id })
    .from(calendars)
    .where(eq(calendars.googleCalendarId, googleCalendarId));
  if (own && (await isForEveryone(db, own.id))) return true;
  try {
    return await isPublicInGoogle(db, deps, googleCalendarId);
  } catch (error) {
    if (!isGone(error)) throw error;
    return false;
  }
}

/** Google can't find this calendar, which isn't the same as it being deleted. */
async function isHidden(db: Database, deps: Deps, googleCalendarId: string) {
  try {
    await request(db, deps, calendarUrl(googleCalendarId), Anything);
    return false;
  } catch (error) {
    if (!isGone(error)) throw error;
    return !wasDeleted(error);
  }
}

/**
 * For an event Google doesn't find on a calendar. When it's the calendar Google
 * can't find, nothing is known of the copy: it's noted, so it's looked for again
 * once the calendar is found, and who manages calendars is told when the event
 * shouldn't be there anymore. Answers whether that's so.
 */
export async function noteIfHidden(
  db: Database,
  deps: Deps,
  eventId: string,
  googleCalendarId: string,
): Promise<boolean> {
  if (!(await isHidden(db, deps, googleCalendarId))) return false;
  await noteCopy(db, eventId, googleCalendarId);
  const { since } = await noteMissing(db, googleCalendarId);
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  const [calendar] = await db
    .select()
    .from(calendars)
    .where(eq(calendars.googleCalendarId, googleCalendarId));
  if (!event || event.cancelledAt || !calendar) return true;
  const place = await placeInGoogle(db, event);
  if (!place || place.isPublic || !(await isForEveryone(db, calendar.id))) {
    return true;
  }
  const app = appName(await getChapterSettings(db));
  await tellCalendarManagers(db, deps, {
    key: `left:${googleCalendarId}:${since.toISOString()}`,
    text: [
      { text: `${app} couldn't take an event off ` },
      { text: calendar.name, bold: true },
      {
        text: ` in Google, because it can't find that calendar there. People may still see the event on it. ${app} takes it off if it finds the calendar again. Until then, compare ${calendar.name} in Google Calendar with ${app}, and ask an admin to delete anything that shouldn't be there.`,
      },
    ],
    subject: `${app} couldn't take an event off ${calendar.name} in Google`,
    href: `/settings/chapter/calendars/${calendar.id}`,
  });
  return true;
}

/**
 * Takes the event's copy off a calendar. Answers false when Google can't find
 * the calendar, so the copy may still be there.
 */
export async function takeOff(
  db: Database,
  deps: Deps,
  eventId: string,
  googleCalendarId: string,
  tellGuests: boolean,
): Promise<boolean> {
  try {
    await request(
      db,
      deps,
      eventUrl(googleCalendarId, googleEventId(eventId), updatesTo(tellGuests)),
      Anything,
      { method: "DELETE" },
    );
    return true;
  } catch (error) {
    if (!isGone(error)) throw error;
    return (
      wasDeleted(error) ||
      !(await noteIfHidden(db, deps, eventId, googleCalendarId))
    );
  }
}

/**
 * Takes an event that belongs on a limited calendar off every public one it
 * still has a copy on, telling no guest. It's for when something stopped it from
 * moving: who can see it matters more than its guests' answers. A cancelled one
 * is left to its own work, which tells its guests.
 */
export async function leavePublic(
  db: Database,
  deps: Deps,
  eventId: string,
  open = (id: string) => isOpen(db, deps, id),
) {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event || event.cancelledAt) return;
  const target = await placeInGoogle(db, event);
  if (!target || target.isPublic) return;
  const recorded = await copyOf(db, eventId);
  const noted = await db
    .select({ id: googleCopyWrites.googleCalendarId })
    .from(googleCopyWrites)
    .where(eq(googleCopyWrites.eventId, eventId));
  for (const id of new Set([
    ...(recorded ? [recorded] : []),
    ...noted.map((n) => n.id),
  ])) {
    if (id === target.googleCalendarId || !(await open(id))) {
      continue;
    }
    await takeOff(db, deps, eventId, id, false);
    // Unless another delivery has put it on its own calendar meanwhile.
    if ((await copyOf(db, eventId)) === id) await recordCopy(db, eventId, null);
  }
}

/**
 * Makes a limited calendar in Google. When that fails, the events waiting for
 * it leave any public calendar they're on, and are written once it's made. The
 * first 5xx only waits for the next run, since Google may be back by then.
 */
export async function makeLimited<T>(
  db: Database,
  deps: Deps,
  step: Step,
  make: () => Promise<T>,
  belongOnIt: SQL,
): Promise<T> {
  try {
    return await make();
  } catch (error) {
    if (error instanceof GoogleUnavailable && error.status >= 500) {
      let isFirst = false as boolean;
      await step(WAITED, async () => {
        isFirst = true;
      });
      if (isFirst) throw error;
    }
    // Without a connection, nothing can be taken off.
    if (!(error instanceof GoogleConnectionBroken)) {
      const waiting = await db
        .select({ id: events.id })
        .from(events)
        .where(
          and(
            belongOnIt,
            or(
              inArray(
                events.id,
                db
                  .select({ id: googleEventCopies.eventId })
                  .from(googleEventCopies),
              ),
              inArray(
                events.id,
                db
                  .select({ id: googleCopyWrites.eventId })
                  .from(googleCopyWrites),
              ),
            ),
          ),
        );
      // Asked once for each calendar, however many events are on it.
      const asked = new Map<string, Promise<boolean>>();
      const open = (id: string) => {
        const answer = asked.get(id) ?? isOpen(db, deps, id);
        asked.set(id, answer);
        return answer;
      };
      // One that can't be taken off doesn't keep the rest there, unless Google
      // is down. This work isn't done either way, so it's tried again.
      const failed: unknown[] = [];
      for (const { id } of waiting) {
        try {
          await leavePublic(db, deps, id, open);
        } catch (failure) {
          failed.push(failure);
          if (isDown(failure)) break;
        }
      }
      throw toThrow([...failed, error]);
    }
    throw error;
  }
}

/** Throws while another delivery is making this calendar public or private. The write is tried again soon. */
export async function refuseWhileSharingChanges(
  db: Database,
  calendarId: string,
) {
  const [running] = await db
    .select({ id: outbox.id })
    .from(outbox)
    .where(
      and(
        inArray(outbox.kind, [CALENDAR_KIND, CALENDAR_SHARING_KIND]),
        sql`${outbox.payload}->>'calendarId' = ${calendarId}`,
        isNull(outbox.doneAt),
        gt(outbox.claimedUntil, now()),
      ),
    )
    .limit(1);
  if (running) throw new Error("The calendar's sharing is still changing.");
}
