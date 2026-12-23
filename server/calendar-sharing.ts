import {
  and,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  notExists,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import {
  CALENDAR_KIND,
  CALENDAR_SHARING_KIND,
  getCalendar,
  mayBeOnGoogle,
  NOT_READY,
  type CalendarAudience,
} from "./calendars.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import type { Database } from "./db/index.ts";
import {
  calendarAudiences,
  calendars,
  googleEventCopies,
  outbox,
} from "./db/schema.ts";
import { canEditEvent, getEvent, type EventDetail } from "./events.ts";
import { googleEventId } from "./google/calendar-sync.ts";
import {
  GoogleConnectionBroken,
  googleRequest,
  type GoogleDeps,
} from "./google/client.ts";
import { googleUrl } from "./google/urls.ts";
import { queueSideEffect } from "./jobs/outbox.ts";
import type { Access } from "./permissions/check.ts";

// Sharing the chapter's Google calendars: with people by email, by a public
// calendar's own addresses, and one event by its public link. Google holds
// who a calendar is shared with. HQ keeps only its requests, as outbox rows
// carried out in server/google/calendar-share.ts.

export const CALENDAR_SHARE_KIND = "calendar-share";
export const CALENDAR_UNSHARE_KIND = "calendar-unshare";
type ShareKind = typeof CALENDAR_SHARE_KIND | typeof CALENDAR_UNSHARE_KIND;

export const SharePayload = z.object({
  calendarId: z.uuid(),
  email: z.string().min(1),
  /** Its place among the calendar's requests: the highest is the newest. */
  number: z.number().int().positive(),
});

/** How long a page waits for each of Google's answers. */
const WAIT_MS = 5_000;

type ShareRequest = z.infer<typeof SharePayload> & {
  kind: ShareKind;
  /** Google has carried it out. */
  done: boolean;
  /** Google has refused it at least once. */
  failed: boolean;
};

/** Every request to share the calendar or stop, oldest first. */
async function shareRequests(
  db: Database,
  calendarId: string,
): Promise<ShareRequest[]> {
  const rows = await db
    .select()
    .from(outbox)
    .where(
      and(
        inArray(outbox.kind, [CALENDAR_SHARE_KIND, CALENDAR_UNSHARE_KIND]),
        sql`${outbox.payload}->>'calendarId' = ${calendarId}`,
      ),
    );
  return rows
    .map((row) => ({
      ...SharePayload.parse(row.payload),
      kind: row.kind as ShareKind,
      done: row.doneAt !== null,
      failed: row.attempts > 0,
    }))
    .sort((a, b) => a.number - b.number);
}

/** The newest request about one person, if there ever was one. */
export async function newestRequest(
  db: Database,
  calendarId: string,
  email: string,
): Promise<ShareRequest | undefined> {
  return (await shareRequests(db, calendarId)).findLast(
    (r) => r.email === email,
  );
}

/**
 * Queues sharing the calendar with a person, or stopping. The caller holds
 * the calendar's row locked, so its requests are numbered one at a time. False
 * when the same request is already waiting, as after a double press.
 */
export async function queueCalendarShare(
  tx: Database,
  kind: ShareKind,
  calendarId: string,
  email: string,
): Promise<boolean> {
  const requests = await shareRequests(tx, calendarId);
  const last = requests.findLast((r) => r.email === email);
  if (last?.kind === kind && !last.done && !last.failed) return false;
  const number = (requests.at(-1)?.number ?? 0) + 1;
  return queueSideEffect(tx, {
    key: `${kind}:${calendarId}:${number}`,
    kind,
    payload: { calendarId, email, number },
  });
}

type ShareToStop = {
  calendarId: string;
  email: string;
  /** HQ shared it with them, so it's known to be shared. */
  byHq: boolean;
};

/**
 * What there is to stop when these addresses leave: every calendar HQ shared
 * with one of them, and every one only some people see, in case it was shared
 * in Google itself. Google answers a stop for someone it wasn't shared with as
 * already done.
 */
export async function sharesToStop(
  db: Database,
  addresses: string[],
): Promise<ShareToStop[]> {
  if (!addresses.length) return [];
  const inGoogle = await db
    .select({ id: calendars.id })
    .from(calendars)
    .where(
      and(
        isNotNull(calendars.googleCalendarId),
        isNull(calendars.subscribedGoogleId),
      ),
    )
    .orderBy(calendars.id);
  const forSome = new Set(
    (
      await db
        .selectDistinct({ id: calendarAudiences.calendarId })
        .from(calendarAudiences)
    ).map((c) => c.id),
  );
  const found: ShareToStop[] = [];
  for (const { id } of inGoogle) {
    const requests = await shareRequests(db, id);
    for (const email of addresses) {
      const last = requests.findLast((r) => r.email === email);
      if (last ? last.kind === CALENDAR_SHARE_KIND : forSome.has(id)) {
        found.push({ calendarId: id, email, byHq: last !== undefined });
      }
    }
  }
  return found;
}

/** Stops Google sharing the chapter's calendars with someone who has left, at these addresses. */
export async function stopSharingWith(
  tx: Database,
  addresses: string[],
): Promise<void> {
  if (!addresses.length) return;
  // Held first, since requests about a calendar are numbered one at a time.
  await tx
    .select({ id: calendars.id })
    .from(calendars)
    .orderBy(calendars.id)
    .for("no key update");
  for (const { calendarId, email } of await sharesToStop(tx, addresses)) {
    await queueCalendarShare(tx, CALENDAR_UNSHARE_KIND, calendarId, email);
  }
}

/**
 * Deletes HQ's requests about people Google has stopped sharing a calendar
 * with, so their addresses aren't kept. A request still waiting about the same
 * person keeps the others, which stop it from undoing them.
 */
export async function forgetStoppedShares(db: Database): Promise<void> {
  const about = [CALENDAR_SHARE_KIND, CALENDAR_UNSHARE_KIND];
  const other = alias(outbox, "other");
  const samePerson = and(
    inArray(other.kind, about),
    sql`${other.payload}->>'calendarId' = ${outbox.payload}->>'calendarId'`,
    sql`${other.payload}->>'email' = ${outbox.payload}->>'email'`,
  );
  const others = db.select({ id: other.id }).from(other);
  await db.delete(outbox).where(
    and(
      inArray(outbox.kind, about),
      notExists(others.where(and(samePerson, isNull(other.doneAt)))),
      // This one is a stop, or came before one.
      exists(
        db
          .select({ id: other.id })
          .from(other)
          .where(
            and(
              samePerson,
              eq(other.kind, CALENDAR_UNSHARE_KIND),
              sql`(${other.payload}->>'number')::int >= (${outbox.payload}->>'number')::int`,
            ),
          ),
      ),
    ),
  );
}

const AclPage = z.object({
  items: z
    .array(
      z.object({
        role: z.string(),
        scope: z.object({ type: z.string(), value: z.string().optional() }),
      }),
    )
    .default([]),
  nextPageToken: z.string().optional(),
});

/** Everyone Google shares the calendar with by email, and as what. */
export async function peopleInGoogle(
  db: Database,
  googleCalendarId: string,
  deps: GoogleDeps,
): Promise<{ email: string; role: string }[]> {
  const people: { email: string; role: string }[] = [];
  let pageToken: string | undefined;
  do {
    const query = new URLSearchParams({
      maxResults: "250",
      ...(pageToken ? { pageToken } : {}),
    });
    const page = await googleRequest(
      {
        db,
        account: "calendar",
        url: googleUrl(
          `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(googleCalendarId)}/acl?${query}`,
          deps.env,
        ),
        schema: AclPage,
      },
      deps,
    );
    for (const { role, scope } of page.items) {
      if (scope.type === "user" && scope.value) {
        people.push({ email: scope.value.toLowerCase(), role });
      }
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  return people;
}

/** The people Google says can see the calendar, or null when it can't be read. */
async function readersInGoogle(
  db: Database,
  googleCalendarId: string,
  deps: GoogleDeps,
): Promise<string[] | null> {
  try {
    // No retries: someone is waiting on the page.
    const people = await peopleInGoogle(db, googleCalendarId, {
      timeoutMs: WAIT_MS,
      retries: 0,
      ...deps,
    });
    return people.filter((p) => p.role === "reader").map((p) => p.email);
  } catch {
    return null;
  }
}

/**
 * Who the calendar is shared with by email: what Google says, with requests
 * still on their way counted as done, unless a newer one about the same person
 * replaces them. HQ keeps trying a share Google refused, so that person stays
 * on the list, where sharing can be stopped. Someone Google wouldn't stop
 * sharing with is still shared with. While Google can't be read, HQ's own
 * requests say who it was last shared with.
 */
async function sharedWith(
  db: Database,
  calendar: { id: string; googleId: string },
  deps: GoogleDeps,
): Promise<string[]> {
  const inGoogle = await readersInGoogle(db, calendar.googleId, deps);
  const people = new Set(inGoogle ?? []);
  const requests = await shareRequests(db, calendar.id);
  for (const r of requests) {
    const newest = requests.findLast((n) => n.email === r.email) === r;
    if (!r.done && !newest) continue;
    const stops = r.kind === CALENDAR_UNSHARE_KIND;
    if (r.done ? inGoogle !== null : r.failed && stops) continue;
    if (!stops) people.add(r.email);
    else people.delete(r.email);
  }
  return [...people].sort();
}

/** Why a calendar everyone in the chapter can see isn't public in Google yet. */
export type NotPublicYet = "events" | "account" | "google";

/**
 * Why the last try at making this calendar public didn't work, or null when it
 * did, or hasn't been tried yet. The daily sweep tries again if nothing else
 * does.
 */
export async function whyNotPublicYet(
  db: Database,
  calendar: { id: string; audience: CalendarAudience },
): Promise<NotPublicYet | null> {
  if (calendar.audience !== "everyone") return null;
  const [row] = await db
    .select({ error: outbox.lastError })
    .from(outbox)
    .where(
      and(
        inArray(outbox.kind, [CALENDAR_KIND, CALENDAR_SHARING_KIND]),
        sql`${outbox.payload}->>'calendarId' = ${calendar.id}`,
        isNull(outbox.doneAt),
        isNotNull(outbox.lastError),
      ),
    )
    .orderBy(desc(outbox.createdAt))
    .limit(1);
  if (!row?.error) return null;
  if (row.error === new GoogleConnectionBroken("calendar").message) {
    return "account";
  }
  return row.error.includes(NOT_READY) ? "events" : "google";
}

/** A public calendar's addresses; null for one only some people see, or not in Google yet. */
export async function calendarAddresses(
  db: Database,
  calendar: { googleId: string | null; audience: CalendarAudience },
): Promise<{ publicUrl: string; icalUrl: string; addUrl: string } | null> {
  if (!calendar.googleId || calendar.audience !== "everyone") return null;
  const id = encodeURIComponent(calendar.googleId);
  const { timeZone } = await getChapterSettings(db);
  return {
    publicUrl: `https://calendar.google.com/calendar/embed?src=${id}&ctz=${encodeURIComponent(timeZone)}`,
    icalUrl: `https://calendar.google.com/calendar/ical/${id}/public/basic.ics`,
    addUrl: `https://calendar.google.com/calendar/r?cid=${id}`,
  };
}

/**
 * A calendar's public address and iCal address, and who it's shared with by
 * email. The caller checks who may see the people.
 */
export async function calendarSharing(
  db: Database,
  calendarId: string,
  deps: GoogleDeps = {},
): Promise<{
  publicUrl: string | null;
  icalUrl: string | null;
  people: string[];
}> {
  const calendar = await getCalendar(db, calendarId);
  if (!calendar?.googleId || calendar.subscribed) {
    return { publicUrl: null, icalUrl: null, people: [] };
  }
  const addresses = await calendarAddresses(db, calendar);
  return {
    publicUrl: addresses?.publicUrl ?? null,
    icalUrl: addresses?.icalUrl ?? null,
    people: await sharedWith(
      db,
      { id: calendar.id, googleId: calendar.googleId },
      deps,
    ),
  };
}

/** Google's page for an event, which anyone can open while its calendar is public. */
function googleEventPage(eventId: string, googleCalendarId: string): string {
  // Google's own links hold both ids in base64, with "@g" for the domain its
  // calendars share.
  const calendar = googleCalendarId.replace(
    /@group\.calendar\.google\.com$/,
    "@g",
  );
  const eid = Buffer.from(`${googleEventId(eventId)} ${calendar}`).toString(
    "base64url",
  );
  return `https://calendar.google.com/calendar/event?eid=${eid}`;
}

/**
 * The event's public Google link, for whoever can edit it. Null for anyone
 * else, on a calendar only some people see, for an event kept off public
 * calendars, and until Google has the event on the calendar it's on now.
 */
export async function publicLinkOf(
  db: Database,
  access: Access,
  event: EventDetail,
): Promise<string | null> {
  if (!event.calendarId || !canEditEvent(access, event)) return null;
  if (event.calendarWhoCanSee !== "everyone") return null;
  if (!mayBeOnGoogle(event, true)) return null;
  const [copy] = await db
    .select({ googleCalendarId: googleEventCopies.googleCalendarId })
    .from(googleEventCopies)
    .innerJoin(
      calendars,
      and(
        eq(calendars.id, event.calendarId),
        eq(calendars.googleCalendarId, googleEventCopies.googleCalendarId),
      ),
    )
    .where(eq(googleEventCopies.eventId, event.id));
  return copy ? googleEventPage(event.id, copy.googleCalendarId) : null;
}

/** `publicLinkOf` for an event by its id. */
export async function eventPublicLink(
  db: Database,
  access: Access,
  eventId: string,
): Promise<string | null> {
  const event = await getEvent(db, eventId);
  return event && publicLinkOf(db, access, event);
}
