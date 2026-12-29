import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import { z } from "zod";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  eventSignUps,
  events,
  memberCalendarAdding,
  memberEventCopies,
} from "../db/schema.ts";
import { fromWallClock } from "../events.ts";
import { isOn } from "../features/check.ts";
import { queueSideEffect, type Handlers, type Step } from "../jobs/outbox.ts";
import { appUrl } from "../jobs/qstash.ts";
import { getTerm, termForToday } from "../terms.ts";
import { googleBody, googleEventId } from "./calendar-sync.ts";
import {
  AccessEnded,
  accessToken,
  CALENDAR_LIST_URL,
  CalendarList,
  connectionRow,
  everyPage,
  type MemberGoogleDeps,
} from "./member-calendar.ts";
import { googleUrl } from "./urls.ts";
import { outsideFetch } from "../mocks/outside.ts";

// Members' own copies of the events they sign up for, in the Google calendar
// they choose. HQ adds, changes and deletes each copy through the outbox, as
// the member (never as HQ's calendar account), under an id made from the
// event's and the member's, so a retry never adds a second one. HQ is the
// source of truth: nothing a member does to a copy in Google changes a
// sign-up.

/** The permission to add events to calendars the member owns, asked for only once adding is on. */
export const ADDING_SCOPE =
  "https://www.googleapis.com/auth/calendar.events.owned";

export const MEMBER_COPY_KIND = "member-event-copy";
export const EVENT_COPIES_KIND = "member-event-copies";

const API = "https://www.googleapis.com/calendar/v3";
// Everything one copy, or one look at the member's calendars, asks of Google
// together, from the outbox.
const TIMEOUT_MS = 30_000;
/** The same, while a member waits on a page or a button. */
export const MEMBER_WAIT_MS = 5_000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Google's id for a member's copy: both ids without hyphens, which is base32hex. */
export function memberEventId(eventId: string, memberId: string): string {
  return `${eventId}${memberId}`.replaceAll("-", "").toLowerCase();
}

/** HQ's page for the event, which every copy links to. */
export function eventLink(eventId: string): string {
  return appUrl(`/events/${eventId}`);
}

/** Whether HQ adds events to members' calendars at all. Both switches are chapter-wide. */
export async function addingSwitchedOn(db: Database): Promise<boolean> {
  return (
    (await isOn(db, "google-calendars", null)) &&
    (await isOn(db, "calendar-adding", null))
  );
}

type Connection = NonNullable<Awaited<ReturnType<typeof connectionRow>>>;

/** The permissions a connection's Google account granted. */
export const granted = (row: Pick<Connection, "scope">) =>
  (row.scope ?? "").split(/[ ,]/);

async function addingRow(db: Database, memberId: string) {
  const [row] = await db
    .select()
    .from(memberCalendarAdding)
    .where(eq(memberCalendarAdding.memberId, memberId));
  return row ?? null;
}

/** Access ended after the member last connected, so HQ stopped using it. */
function stoppedFor(
  adding: Awaited<ReturnType<typeof addingRow>>,
  connection: Connection,
): boolean {
  return Boolean(
    adding?.stoppedAt &&
    adding.stoppedAt.getTime() >= connection.updatedAt.getTime(),
  );
}

export type AddingSettings = {
  /** They let HQ add events (Google's permission), when they connected. */
  allowed: boolean;
  /** Events they sign up for are added. On from the moment they connect. */
  on: boolean;
  /** The Google calendar copies go to; null for their main one. */
  calendarId: string | null;
  /** HQ found their access ended and stopped adding. */
  stopped: boolean;
};

/** The member's adding settings, or null while adding is switched off or they aren't connected. */
export async function addingSettings(
  db: Database,
  memberId: string,
): Promise<AddingSettings | null> {
  if (!(await addingSwitchedOn(db))) return null;
  const connection = await connectionRow(db, memberId);
  if (!connection) return null;
  const adding = await addingRow(db, memberId);
  const allowed = granted(connection).includes(ADDING_SCOPE);
  return {
    allowed,
    on: allowed && (adding?.on ?? true),
    calendarId: adding?.googleCalendarId ?? null,
    stopped: stoppedFor(adding, connection),
  };
}

// Queueing.

/**
 * Queues bringing the member's copy of the event in line: adding it when
 * they've signed up and adding is on (or `add` asks for it), deleting it once
 * they cancel. Nothing while adding is switched off.
 */
export async function queueMemberCopy(
  tx: Database,
  eventId: string,
  memberId: string,
  { add = false }: { add?: boolean } = {},
): Promise<void> {
  if (!(await addingSwitchedOn(tx))) return;
  await queueSideEffect(tx, {
    key: `${MEMBER_COPY_KIND}:${eventId}:${memberId}:${randomUUID()}`,
    kind: MEMBER_COPY_KIND,
    payload: { eventId, memberId, add },
  });
}

/**
 * Queues bringing every member's copy of the event in line, after it changed
 * or went. Nothing when no member has a copy.
 */
export async function queueEventCopies(
  tx: Database,
  eventId: string,
): Promise<void> {
  if (!(await addingSwitchedOn(tx))) return;
  const [copied] = await tx
    .select({ memberId: memberEventCopies.memberId })
    .from(memberEventCopies)
    .where(eq(memberEventCopies.eventId, eventId))
    .limit(1);
  if (!copied) return;
  await queueSideEffect(tx, {
    key: `${EVENT_COPIES_KIND}:${eventId}:${randomUUID()}`,
    kind: EVENT_COPIES_KIND,
    payload: { eventId },
  });
}

// Calling Google as the member.

type MemberAccess = {
  db: Database;
  deps: MemberGoogleDeps;
  token: string;
  /** One deadline for everything asked of Google with this access. */
  signal: AbortSignal;
};

async function memberAccess(
  db: Database,
  connection: Connection,
  deps: MemberGoogleDeps,
): Promise<MemberAccess> {
  const env = deps.env ?? process.env;
  const signal = AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS);
  const token = await accessToken(db, connection, {
    env,
    fetchFn: deps.fetch ?? outsideFetch,
    signal,
  });
  return { db, deps, token, signal };
}

/** Google answered that the copy isn't there. */
class Gone extends Error {}
/** Google refused because a copy with that id is already there. */
class Taken extends Error {}
/** Google won't let the member use that calendar so: it isn't theirs, or not shared with them. */
class NotWritable extends Error {}

const Refusal = z.object({
  error: z.object({
    status: z.string().optional(),
    errors: z.array(z.object({ reason: z.string().optional() })).optional(),
  }),
});

// Google's reasons for refusing a write to a calendar the member can only read.
const NOT_WRITABLE = new Set(["requiredAccessLevel", "forbidden"]);

/**
 * Why Google answered 403: the adding permission withdrawn (HQ stops), a
 * calendar the member can't write to, or anything else, such as a rate or
 * daily limit, which is retried.
 */
function refusal(json: unknown): Error {
  const parsed = Refusal.safeParse(json);
  const reason = parsed.success
    ? parsed.data.error.errors?.[0]?.reason
    : undefined;
  if (reason === "insufficientPermissions") return new AccessEnded();
  if (reason && NOT_WRITABLE.has(reason)) return new NotWritable();
  return new Error(`Google answered 403 (${reason ?? "no reason"}).`);
}

async function call(
  access: MemberAccess,
  url: string,
  init: { method?: string; body?: unknown } = {},
): Promise<unknown> {
  const env = access.deps.env ?? process.env;
  const response = await (access.deps.fetch ?? outsideFetch)(
    googleUrl(url, env),
    {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${access.token}`,
        ...(init.body === undefined
          ? {}
          : { "Content-Type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: access.signal,
    },
  );
  // Revoked or expired.
  if (response.status === 401) throw new AccessEnded();
  if (response.status === 403)
    throw refusal(await response.json().catch(() => undefined));
  if (response.status === 404 || response.status === 410) throw new Gone();
  if (response.status === 409) throw new Taken();
  // Errors carry the status only: Google's body can quote an address.
  if (!response.ok) throw new Error(`Google answered ${response.status}.`);
  const text = await response.text();
  return text ? JSON.parse(text) : undefined;
}

/** The member's calendars: all they can see, or only the ones they own, which copies can go to. */
async function memberCalendars(access: MemberAccess, owned = false) {
  const query = owned
    ? "?minAccessRole=owner&maxResults=250"
    : "?maxResults=250";
  const list = await everyPage(async (next) =>
    CalendarList.parse(
      await call(access, `${CALENDAR_LIST_URL}${query}${next}`),
    ),
  );
  return list.map((c) => ({
    id: c.id,
    name: c.summaryOverride ?? c.summary ?? c.id,
    primary: Boolean(c.primary),
  }));
}

const eventsUrl = (calendarId: string, rest = "") =>
  `${API}/calendars/${encodeURIComponent(calendarId)}/events${rest}`;

// Finding events already in the member's calendars.

const FoundEvents = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        status: z.string().optional(),
        iCalUID: z.string().optional(),
        description: z.string().optional(),
      }),
    )
    .default([]),
  nextPageToken: z.string().optional(),
});

/**
 * Which of the events are already in the member's Google Calendar, and in
 * which calendar: a copy HQ added (by its id), one saved from the public
 * calendar or the downloaded file (by the chapter event's iCalendar UID), or
 * one added through Google's link (by HQ's link in its description).
 */
async function findInGoogle(
  db: Database,
  access: MemberAccess,
  memberId: string,
  eventIds: string[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (eventIds.length === 0) return found;
  const rows = await db
    .select({ id: events.id, startsAt: events.startsAt, endsAt: events.endsAt })
    .from(events)
    .where(inArray(events.id, eventIds));
  if (rows.length === 0) return found;
  const from = Math.min(...rows.map((r) => r.startsAt.getTime())) - DAY_MS;
  const to = Math.max(...rows.map((r) => r.endsAt.getTime())) + DAY_MS;
  const query = new URLSearchParams({
    timeMin: new Date(from).toISOString(),
    timeMax: new Date(to).toISOString(),
    singleEvents: "true",
    maxResults: "2500",
  });
  for (const calendar of await memberCalendars(access)) {
    const items = await everyPage(async (next) =>
      FoundEvents.parse(
        await call(access, eventsUrl(calendar.id, `?${query}${next}`)),
      ),
    ).catch((error: unknown) => {
      // One calendar that's gone or can't be read doesn't hide the others.
      if (error instanceof Gone || error instanceof NotWritable) return [];
      throw error;
    });
    for (const item of items) {
      if (item.status === "cancelled") continue;
      for (const { id } of rows) {
        if (found.has(id)) continue;
        if (
          item.id === memberEventId(id, memberId) ||
          item.iCalUID === `${googleEventId(id)}@google.com` ||
          (item.description ?? "").includes(eventLink(id))
        ) {
          found.set(id, calendar.name);
        }
      }
    }
  }
  return found;
}

/**
 * The Google calendar the event is in for this member, whether HQ added it
 * or they did, or null: also when they aren't connected or Google doesn't
 * answer, so the page still works.
 */
export async function eventInGoogleCalendar(
  db: Database,
  memberId: string,
  eventId: string,
  deps: MemberGoogleDeps = {},
): Promise<{ calendarName: string } | null> {
  const connection = await connectionRow(db, memberId);
  if (!connection?.refreshToken) return null;
  try {
    const access = await memberAccess(db, connection, deps);
    const name = (await findInGoogle(db, access, memberId, [eventId])).get(
      eventId,
    );
    return name ? { calendarName: name } : null;
  } catch {
    return null;
  }
}

/**
 * The calendars the member owns, which copies can go to, or null when they
 * aren't connected or Google doesn't answer.
 */
export async function addableCalendars(
  db: Database,
  memberId: string,
  deps: MemberGoogleDeps = {},
): Promise<{ id: string; name: string; primary: boolean }[] | null> {
  const connection = await connectionRow(db, memberId);
  if (!connection?.refreshToken) return null;
  try {
    return await memberCalendars(
      await memberAccess(db, connection, deps),
      true,
    );
  } catch {
    return null;
  }
}

/**
 * The events the member is signed up for, not cancelled, that start in this
 * term: the one today is in, or between terms the one marked current.
 */
async function signedUpThisTerm(
  db: Database,
  memberId: string,
): Promise<string[]> {
  const thisTerm = await termForToday(db);
  const term = thisTerm && (await getTerm(db, thisTerm.id));
  if (!term) return [];
  const { timeZone } = await getChapterSettings(db);
  const from = fromWallClock(`${term.startsOn}T00:00`, timeZone);
  const to = new Date(
    fromWallClock(`${term.endsOn}T00:00`, timeZone).getTime() + DAY_MS,
  );
  const rows = await db
    .select({ id: events.id })
    .from(eventSignUps)
    .innerJoin(events, eq(events.id, eventSignUps.eventId))
    .where(
      and(
        eq(eventSignUps.memberId, memberId),
        isNull(eventSignUps.cancelledAt),
        isNull(events.cancelledAt),
        gte(events.startsAt, from),
        lt(events.startsAt, to),
      ),
    );
  return rows.map((r) => r.id);
}

type Offer = { eventIds: string[]; calendarName: string };

async function offerFor(
  db: Database,
  memberId: string,
  deps: MemberGoogleDeps,
): Promise<Offer | null> {
  const settings = await addingSettings(db, memberId);
  if (!settings?.on || settings.stopped) return null;
  const signedUp = await signedUpThisTerm(db, memberId);
  if (signedUp.length === 0) return null;
  const connection = (await connectionRow(db, memberId))!;
  try {
    const access = await memberAccess(db, connection, deps);
    const there = await findInGoogle(db, access, memberId, signedUp);
    const eventIds = signedUp.filter((id) => !there.has(id));
    if (eventIds.length === 0) return null;
    const calendars = await memberCalendars(access, true);
    const target =
      calendars.find((c) => c.id === settings.calendarId) ??
      calendars.find((c) => c.primary);
    return target ? { eventIds, calendarName: target.name } : null;
  } catch {
    return null;
  }
}

/**
 * This term's signed-up events that aren't in the member's Google Calendar,
 * for the catch-up offer: null when there are none, or adding is off.
 */
export async function catchUpOffer(
  db: Database,
  memberId: string,
  deps: MemberGoogleDeps = {},
): Promise<{ count: number; calendarName: string } | null> {
  const offer = await offerFor(db, memberId, deps);
  return offer
    ? { count: offer.eventIds.length, calendarName: offer.calendarName }
    : null;
}

/** Queues adding each event of the catch-up offer, and says how many. */
export async function queueCatchUp(
  tx: Database,
  memberId: string,
  deps: MemberGoogleDeps = {},
): Promise<number> {
  const offer = await offerFor(tx, memberId, deps);
  for (const eventId of offer?.eventIds ?? []) {
    await queueMemberCopy(tx, eventId, memberId, { add: true });
  }
  return offer?.eventIds.length ?? 0;
}

// Carrying out the copies.

const copyDescription = (eventId: string, app: string) =>
  `Deleting this doesn't cancel your sign-up. Cancel it in ${app}: ${eventLink(eventId)}`;

/**
 * Brings one member's copy of one event in line. Access that ended stops it
 * cleanly: HQ marks it and asks Google nothing more for them.
 */
async function syncCopy(
  db: Database,
  deps: MemberGoogleDeps,
  step: Step,
  eventId: string,
  memberId: string,
  add: boolean,
): Promise<void> {
  const [copy] = await db
    .select()
    .from(memberEventCopies)
    .where(
      and(
        eq(memberEventCopies.eventId, eventId),
        eq(memberEventCopies.memberId, memberId),
      ),
    );
  const connection = await connectionRow(db, memberId);
  if (!connection?.refreshToken) return;
  if (!granted(connection).includes(ADDING_SCOPE)) return;
  const adding = await addingRow(db, memberId);
  if (stoppedFor(adding, connection)) return;

  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  const [signUp] = await db
    .select({ cancelledAt: eventSignUps.cancelledAt })
    .from(eventSignUps)
    .where(
      and(
        eq(eventSignUps.eventId, eventId),
        eq(eventSignUps.memberId, memberId),
      ),
    );
  const signedUp = Boolean(signUp && !signUp.cancelledAt);
  const wanted =
    Boolean(event) &&
    !event?.cancelledAt &&
    signedUp &&
    (Boolean(copy) || add || (adding?.on ?? true));
  if (!wanted && !copy) return;

  try {
    const access = await memberAccess(db, connection, deps);
    const googleId = memberEventId(eventId, memberId);
    if (!wanted) {
      await step(`delete:${memberId}`, async () => {
        try {
          await call(
            access,
            eventsUrl(copy!.googleCalendarId, `/${googleId}`),
            {
              method: "DELETE",
            },
          );
        } catch (error) {
          if (!(error instanceof Gone)) throw error;
        }
        await db
          .delete(memberEventCopies)
          .where(
            and(
              eq(memberEventCopies.eventId, eventId),
              eq(memberEventCopies.memberId, memberId),
            ),
          );
      });
      return;
    }
    const calendarId =
      copy?.googleCalendarId ??
      adding?.googleCalendarId ??
      (await memberCalendars(access, true)).find((c) => c.primary)?.id;
    if (!calendarId) throw new Error("The member has no main calendar.");
    const settings = await getChapterSettings(db);
    const { timeZone } = settings;
    const chapter = googleBody(event!, timeZone);
    const body = {
      id: googleId,
      status: "confirmed",
      summary: chapter.summary,
      description: copyDescription(eventId, appName(settings)),
      location: chapter.location,
      start: chapter.start,
      end: chapter.end,
    };
    await step(`write:${memberId}`, async () => {
      const put = () =>
        call(access, eventsUrl(calendarId, `/${googleId}`), {
          method: "PUT",
          body,
        });
      try {
        await put();
      } catch (error) {
        if (!(error instanceof Gone)) throw error;
        try {
          await call(access, eventsUrl(calendarId), { method: "POST", body });
        } catch (inner) {
          // Google keeps a deleted copy's id, so that one is brought back.
          if (!(inner instanceof Taken)) throw inner;
          await put();
        }
      }
      await db
        .insert(memberEventCopies)
        .values({ eventId, memberId, googleCalendarId: calendarId })
        .onConflictDoUpdate({
          target: [memberEventCopies.eventId, memberEventCopies.memberId],
          set: { googleCalendarId: calendarId },
        });
    });
  } catch (error) {
    // A calendar the member can't write to: nothing to add there, and
    // nothing to retry. Their other copies carry on.
    if (error instanceof NotWritable) return;
    if (!(error instanceof AccessEnded)) throw error;
    await db
      .insert(memberCalendarAdding)
      .values({ memberId, stoppedAt: now() })
      .onConflictDoUpdate({
        target: memberCalendarAdding.memberId,
        set: { stoppedAt: now() },
      });
  }
}

const CopyPayload = z.object({
  eventId: z.uuid(),
  memberId: z.uuid(),
  add: z.boolean().default(false),
});
const EventPayload = z.object({ eventId: z.uuid() });

/** The handlers for the kinds this file queues. */
export function memberCopyHandlers(deps: MemberGoogleDeps = {}): Handlers {
  return {
    [MEMBER_COPY_KIND]: async ({ payload, step, db }) => {
      const { eventId, memberId, add } = CopyPayload.parse(payload);
      await syncCopy(db, deps, step, eventId, memberId, add);
    },
    // Every copy of a changed or deleted event, one step per member.
    [EVENT_COPIES_KIND]: async ({ payload, step, db }) => {
      const { eventId } = EventPayload.parse(payload);
      const copies = await db
        .select({ memberId: memberEventCopies.memberId })
        .from(memberEventCopies)
        .where(eq(memberEventCopies.eventId, eventId));
      for (const { memberId } of copies) {
        await syncCopy(db, deps, step, eventId, memberId, false);
      }
    },
  };
}
