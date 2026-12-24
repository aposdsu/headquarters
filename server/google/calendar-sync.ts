import { createHash } from "node:crypto";
import { TZDate } from "@date-fns/tz";
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import {
  CALENDAR_DELETE_KIND,
  CALENDAR_KIND,
  CALENDAR_NAME_KIND,
  CALENDAR_SHARING_KIND,
  EVENT_KIND,
  eventCalendar,
  GUEST_KIND,
  googleCalendarsOn,
  NOT_OPENING,
  isForEveryone,
  mayBeOnGoogle,
  placeInGoogle,
  type GooglePlace,
  PRIVATE_CALENDAR_BY_ROW,
  PRIVATE_CALENDAR_KIND,
  PRIVATE_CALENDAR_ROW,
  privateCalendarId,
  queueCalendarCreate,
  queueEventSync,
  queuePrivateCalendarCreate,
} from "../calendars.ts";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  calendars,
  chapterSettings,
  eventGuests,
  events,
  googleCalendarsMissing,
  googleCopyWrites,
  googleEventCopies,
  outbox,
} from "../db/schema.ts";
import type { DailyTask } from "../jobs/handlers.ts";
import type { QStashClient } from "../jobs/qstash.ts";
import {
  deliverSoon,
  onlyWaits,
  OutOfTime,
  queuedWorkIn,
  queueSideEffect,
  stopIfOutOfTime,
  UntilSweep,
  Waiting,
  type Handler,
  type Handlers,
  type Step,
} from "../jobs/outbox.ts";
import type { TextPart } from "../notifications/model.ts";
import { sendNotificationToMembers } from "../notifications/send.ts";
import { holdersOf } from "../permissions/last-admin.ts";
import {
  GoogleBadResponse,
  GoogleConnectionBroken,
  GoogleDailyLimit,
  GoogleNeedsPermission,
  GoogleRequestFailed,
  GoogleTimeout,
  GoogleUnavailable,
  refusedForGood,
  googleRequest,
  type GoogleDeps,
} from "./client.ts";
import { sameAddress } from "./connect.ts";
import { getGoogleConnection } from "./tokens.ts";
import { googleUrl } from "./urls.ts";
import { GOOGLE_PAGE } from "./warning.ts";

// Carries out the outbox rows that keep the chapter's Google calendars in
// line with HQ (queued from server/calendars.ts), and the daily check that
// puts back anything changed in Google itself. Every call is made as HQ's
// calendar account. HQ holds the master copy: Google is only made to match.

const API = "https://www.googleapis.com/calendar/v3";
const DAY_MS = 24 * 60 * 60 * 1000;
// The daily check looks at events that ended up to a week ago, and every
// upcoming one.
const CHECK_FROM_MS = 7 * DAY_MS;
// The daily check hides guests from each other on this many existing events a
// day, so Google never gets a burst of writes.
const GUEST_LISTS_A_DAY = 25;
const GUEST_LISTS_KIND = "google-guest-lists";
// How long Google may still carry out a write whose answer never came.
const SENDING_MS = 10 * 60 * 1000;

/** Google's client options, and the QStash to ask for deliveries (tests pass a fake). */
type Deps = GoogleDeps & { qstash?: QStashClient | null };

const Anything = z.unknown();
const Made = z.object({ id: z.string().min(1) });
const CalendarAnswer = z.object({ summary: z.string().optional() });

/** Google's id for an HQ event: its id without hyphens, which is base32hex. */
export function googleEventId(eventId: string): string {
  return eventId.replaceAll("-", "").toLowerCase();
}

/** The HQ event a Google id was made from, or null for one HQ didn't make. */
function hqEventId(googleId: string): string | null {
  const parts =
    /^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/.exec(
      googleId,
    );
  return parts && parts.slice(1).join("-");
}

function calendarUrl(googleCalendarId: string, rest = ""): string {
  return `${API}/calendars/${encodeURIComponent(googleCalendarId)}${rest}`;
}

function eventUrl(googleCalendarId: string, googleId: string, rest = "") {
  return calendarUrl(googleCalendarId, `/events/${googleId}${rest}`);
}

/** Google answered that it was deleted, not only that it can't be found. */
const wasDeleted = (error: unknown) =>
  error instanceof GoogleRequestFailed && error.status === 410;

/** Google answered that the calendar or event isn't there. */
function isGone(error: unknown): boolean {
  return (
    error instanceof GoogleRequestFailed &&
    (error.status === 404 || error.status === 410)
  );
}

function request<T>(
  db: Database,
  deps: Deps,
  url: string,
  schema: z.ZodType<T>,
  init: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
    once?: boolean;
  } = {},
): Promise<T> {
  return googleRequest(
    { db, account: "calendar", url: googleUrl(url, deps.env), schema, ...init },
    deps,
  );
}

/** Deletes something at Google that may already be gone. */
async function remove(db: Database, deps: Deps, url: string) {
  try {
    await request(db, deps, url, Anything, { method: "DELETE" });
  } catch (error) {
    if (!isGone(error)) throw error;
  }
}

// Calendars.

const CalendarPayload = z.object({ calendarId: z.uuid() });

/** The address of the calendar account HQ acts as now. */
const connectedAddress = async (db: Database, deps: Deps) =>
  (await getGoogleConnection(db, "calendar", deps.env))?.email ?? null;

async function readCalendar(db: Database, id: string) {
  const [calendar] = await db
    .select()
    .from(calendars)
    .where(eq(calendars.id, id));
  return calendar;
}

/** Anyone can see it, so its events' public links work outside the chapter. */
const PUBLIC_RULE = { role: "reader", scope: { type: "default" } };

/**
 * Makes the Google calendar public or private to match who can see it in HQ,
 * and looks again once Google has answered: a change saved in between may have
 * been carried out first. Events that can't be on a public calendar leave
 * before it becomes one.
 */
async function matchSharing(
  db: Database,
  deps: Deps,
  calendarId: string,
  googleCalendarId: string,
): Promise<void> {
  let open = await isForEveryone(db, calendarId);
  for (;;) {
    if (open) {
      await holding(db, calendarId, "events", () =>
        clearBeforeOpening(db, deps, calendarId, googleCalendarId),
      );
      open = await isForEveryone(db, calendarId);
    }
    if (open) {
      await holding(db, calendarId, "google", () =>
        request(db, deps, calendarUrl(googleCalendarId, "/acl"), Made, {
          method: "POST",
          body: PUBLIC_RULE,
        }),
      );
    } else {
      await makePrivate(db, deps, googleCalendarId);
    }
    const still = await isForEveryone(db, calendarId);
    if (still === open) {
      await db
        .update(calendars)
        .set(NOT_OPENING)
        .where(eq(calendars.id, calendarId));
      return;
    }
    open = still;
  }
}

/** Notes what kept the calendar from opening, for its page, when this step fails. */
async function holding<T>(
  db: Database,
  calendarId: string,
  openingHeldBy: "events" | "google",
  step: () => Promise<T>,
): Promise<T> {
  try {
    return await step();
  } catch (error) {
    // The account needs reconnecting, which says nothing about this calendar.
    if (!(error instanceof GoogleConnectionBroken)) {
      await db
        .update(calendars)
        .set({ openingHeldBy })
        // Limited meanwhile, it isn't waiting to open anymore.
        .where(
          and(eq(calendars.id, calendarId), isNotNull(calendars.openingSince)),
        );
    }
    throw error;
  }
}

/** Google names the rule for "anyone" after its scope. */
const makePrivate = (db: Database, deps: Deps, googleCalendarId: string) =>
  remove(db, deps, calendarUrl(googleCalendarId, "/acl/default"));

/**
 * Readies a calendar to open to everyone: takes off every copy that doesn't
 * belong on it once it's public, and brings the rest up to date. It asks Google
 * what's there, however long ago it was, so a copy HQ has no record of goes
 * too. A copy just written counts as up to date once Google has accepted it.
 * Throws while that isn't done, or any write may still be on its way there, and
 * the calendar stays private.
 */
async function clearBeforeOpening(
  db: Database,
  deps: Deps,
  calendarId: string,
  googleCalendarId: string,
) {
  // Landing later, it would undo what's written here.
  const [onItsWay] = await db
    .select({ eventId: googleCopyWrites.eventId })
    .from(googleCopyWrites)
    .where(
      and(
        eq(googleCopyWrites.googleCalendarId, googleCalendarId),
        gt(googleCopyWrites.sendingUntil, now()),
      ),
    )
    .limit(1);
  if (onItsWay) {
    throw new Error("An event is still being written to the calendar.");
  }
  const { timeZone } = await getChapterSettings(db);
  const accepted = new Set<string>();
  // An edit saved meanwhile is found by looking again.
  for (let pass = 0; pass < PASSES; pass++) {
    let ready = true;
    const { copies } = await listGoogleEvents(db, deps, googleCalendarId);
    for (const copy of copies) {
      const id = copy.status === "cancelled" ? null : hqEventId(copy.id);
      if (!id) continue;
      const [event] = await db.select().from(events).where(eq(events.id, id));
      const place =
        event && !event.cancelledAt ? await placeInGoogle(db, event) : null;
      if (place?.calendarId === calendarId) {
        const body = googleBody(event!, timeZone);
        if (matches(copy, body)) continue;
        const last = await lastWrite(db, id);
        const sent = sentHash(body, await attendeesOf(db, id));
        if (
          last?.sentHash === sent &&
          (accepted.has(id) || last.returnedHash === detailsHash(copy))
        ) {
          continue;
        }
      }
      ready = false;
      await noteCopy(db, id, googleCalendarId);
      await syncEvent(db, deps, atOnce, id);
      accepted.add(id);
    }
    if (ready) return;
  }
  throw new Error("The calendar's events kept changing.");
}

const AclPage = z.object({
  items: z
    .array(z.object({ scope: z.object({ type: z.string() }) }))
    .default([]),
  nextPageToken: z.string().optional(),
});

/** Whether Google lets anyone read the calendar. */
async function isPublicInGoogle(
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
async function isOpen(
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
async function noteIfHidden(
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
  await tellCalendarManagers(db, deps, {
    key: `left:${googleCalendarId}:${since.toISOString()}`,
    text: [
      { text: "HQ couldn't take an event off " },
      { text: calendar.name, bold: true },
      {
        text: ` in Google, because it can't find that calendar there. People may still see the event on it. HQ takes it off if it finds the calendar again. Until then, compare ${calendar.name} in Google Calendar with HQ, and ask an admin to delete anything that shouldn't be there.`,
      },
    ],
    subject: `HQ couldn't take an event off ${calendar.name} in Google`,
    href: `/settings/chapter/calendars/${calendar.id}`,
  });
  return true;
}

/**
 * Takes the event's copy off a calendar. Answers false when Google can't find
 * the calendar, so the copy may still be there.
 */
async function takeOff(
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
async function leavePublic(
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
 * Which of several failures the work ends with: the one that's tried again
 * soonest. An ordinary failure is, then a limit, then running out of time. The
 * rest wait until something else changes, so they never hide those.
 */
const toThrow = (errors: unknown[]) =>
  errors.find((error) => !onlyWaits(error)) ??
  errors.find((error) => !(error instanceof Waiting)) ??
  errors.find((error) => error instanceof OutOfTime) ??
  errors[0];

/** Nothing else asked of Google now would get through either. */
const isDown = (error: unknown) =>
  error instanceof GoogleUnavailable ||
  error instanceof GoogleTimeout ||
  error instanceof GoogleDailyLimit ||
  error instanceof GoogleConnectionBroken ||
  // What fetch throws when the connection fails.
  error instanceof TypeError;

/** The step that says making a calendar has waited out one 5xx. */
const WAITED = "waited";

/**
 * Makes a limited calendar in Google. When that fails, the events waiting for
 * it leave any public calendar they're on, and are written once it's made. The
 * first 5xx only waits for the next run, since Google may be back by then.
 */
async function makeLimited<T>(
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

/**
 * Makes the calendar in Google, public when it's for everyone in the
 * chapter, and records Google's id. Only this kind of row makes calendars, one
 * row per calendar, so two deliveries never make it twice.
 *
 * Google gives a new calendar no id we could choose, so when its answer is
 * lost, the next try makes another and the first is left in the account, empty
 * and unshared. HQ can't look for it either: listing the account's calendars
 * needs a permission it doesn't ask for. So a try that may have made it isn't
 * repeated at once.
 */
function createCalendar(deps: Deps): Handler {
  return async ({ payload, step, db }) => {
    const { calendarId } = CalendarPayload.parse(payload);
    const calendar = await readCalendar(db, calendarId);
    if (!calendar) return; // deleted in HQ before it was made
    if (calendar.subscribedGoogleId) return; // someone else's
    if (!calendar.googleCalendarId) {
      const { timeZone } = await getChapterSettings(db);
      await step("create", async () => {
        const madeBy = await connectedAddress(db, deps);
        const make = () =>
          request(db, deps, `${API}/calendars`, Made, {
            method: "POST",
            body: { summary: calendar.name, timeZone },
            once: true,
          });
        const made = (await isForEveryone(db, calendarId))
          ? await make()
          : await makeLimited(
              db,
              deps,
              step,
              make,
              // A requirement's calendar is never limited, so they picked it.
              eq(events.calendarId, calendarId),
            );
        const saved = await db
          .update(calendars)
          .set({ googleCalendarId: made.id, googleMadeBy: madeBy })
          .where(eq(calendars.id, calendarId))
          .returning({ id: calendars.id });
        // Deleted in HQ while Google made it.
        if (saved.length === 0) await remove(db, deps, calendarUrl(made.id));
      });
    }
    const googleCalendarId = (await readCalendar(db, calendarId))
      ?.googleCalendarId;
    if (!googleCalendarId) return;
    if (await isForEveryone(db, calendarId)) {
      await step("public", () =>
        matchSharing(db, deps, calendarId, googleCalendarId),
      );
    }
    // Its events go in now: their own rows ran before it existed and wait
    // for a later delivery.
    await syncEach(db, deps, step, await eventsBelongingOn(db, calendarId), {
      makingCalendar: true,
    });
  };
}

/** Recent and upcoming events that aren't cancelled. */
async function recentEvents(db: Database) {
  const from = new Date(now().getTime() - CHECK_FROM_MS);
  return db
    .select({
      id: events.id,
      keepOffPublic: events.keepOffPublic,
      whoCanSee: events.whoCanSee,
    })
    .from(events)
    .where(and(gt(events.endsAt, from), isNull(events.cancelledAt)));
}

/**
 * Makes HQ's own private calendar in Google, which holds the events that can't
 * be on a public one so that their guests keep their invitations, and puts
 * them in. Only its own kind of row makes it.
 */
function createPrivateCalendar(deps: Deps): Handler {
  return async ({ step, db }) => {
    if (!(await privateCalendarId(db))) {
      const settings = await getChapterSettings(db);
      await step("create", async () => {
        const madeBy = await connectedAddress(db, deps);
        const made = await makeLimited(
          db,
          deps,
          step,
          () =>
            request(db, deps, `${API}/calendars`, Made, {
              method: "POST",
              body: { summary: appName(settings), timeZone: settings.timeZone },
              once: true,
            }),
          eq(events.keepOffPublic, true),
        );
        await db
          .insert(chapterSettings)
          .values([
            { name: PRIVATE_CALENDAR_ROW, value: made.id },
            ...(madeBy
              ? [{ name: PRIVATE_CALENDAR_BY_ROW, value: madeBy }]
              : []),
          ])
          .onConflictDoNothing();
      });
    }
    const id = await privateCalendarId(db);
    if (!id) return;
    const belong: string[] = [];
    for (const event of await recentEvents(db)) {
      if (mayBeOnGoogle(event, true)) continue;
      if ((await placeInGoogle(db, event))?.googleCalendarId === id) {
        belong.push(event.id);
      }
    }
    await syncEach(db, deps, step, belong);
    // What waited for the calendar can go out now.
    await deliverSoon(deps.qstash);
  };
}

/** The recent and upcoming events that belong on a calendar. */
async function eventsBelongingOn(
  db: Database,
  calendarId: string,
): Promise<string[]> {
  const recent = await recentEvents(db);
  const on: string[] = [];
  for (const { id } of recent) {
    if ((await eventCalendar(db, id))?.id === calendarId) on.push(id);
  }
  return on;
}

/** Gives the Google calendar the calendar's current name. */
function renameCalendar(deps: Deps): Handler {
  return async ({ payload, db }) => {
    const { calendarId } = CalendarPayload.parse(payload);
    const calendar = await readCalendar(db, calendarId);
    // Not made yet, it's made with its current name.
    if (!calendar?.googleCalendarId) return;
    await request(db, deps, calendarUrl(calendar.googleCalendarId), Anything, {
      method: "PATCH",
      body: { summary: calendar.name },
    });
  };
}

/**
 * Makes the Google calendar public or private to match who can see it in
 * HQ now. Its events follow the calendar, so their public links stop or
 * start working with it.
 */
function shareCalendar(deps: Deps): Handler {
  return async ({ payload, db }) => {
    const { calendarId } = CalendarPayload.parse(payload);
    const calendar = await readCalendar(db, calendarId);
    // Not made yet, it's made public or private as it is then.
    if (!calendar?.googleCalendarId) return;
    await matchSharing(db, deps, calendarId, calendar.googleCalendarId);
  };
}

const DeletePayload = z.object({
  // Work queued before these were kept has neither.
  name: z.string().optional(),
  googleMadeBy: z.string().nullable().default(null),
  googleCalendarId: z.string().nullable(),
  eventIds: z.array(z.uuid()),
});

/**
 * Moves the deleted calendar's events to where they belong now, then deletes
 * it from Google. While Google can't find it, it may still be there, so each
 * daily sweep tries again until it's deleted or counts as gone.
 */
function deleteCalendar(deps: Deps): Handler {
  return async ({ payload, step, db }) => {
    const { name, googleCalendarId, googleMadeBy, eventIds } =
      DeletePayload.parse(payload);
    await syncEach(db, deps, step, eventIds);
    if (!googleCalendarId) return;
    await step("delete", async () => {
      try {
        await request(db, deps, calendarUrl(googleCalendarId), Anything, {
          method: "DELETE",
        });
      } catch (error) {
        if (!isGone(error)) throw error;
        if (wasDeleted(error)) return;
        const { days } = await noteMissing(db, googleCalendarId);
        if (days >= MISSING_DAYS && (await seesOneBy(db, deps, googleMadeBy))) {
          return;
        }
        await tellCalendarManagers(db, deps, {
          key: `deleted:${googleCalendarId}`,
          text: [
            { text: "HQ couldn't delete " },
            name ? { text: name, bold: true } : { text: "a calendar" },
            {
              text: ` from Google, because it can't find that calendar there. People may still see it and its events. HQ deletes it if it turns up again. Until then, ask an admin to look for ${name ?? "it"} in Google Calendar, and to delete it there if they find it.`,
            },
          ],
          subject: `HQ couldn't delete ${name ?? "a calendar"} from Google`,
          href: "/settings/chapter/calendars",
        });
        throw new UntilSweep("Google can't find the calendar to delete.");
      }
    });
    await forgetCalendar(db, googleCalendarId);
  };
}

// Events.

const GoogleTime = z.object({
  dateTime: z.string().optional(),
  date: z.string().optional(),
});

const GoogleEvent = z.object({
  id: z.string(),
  status: z.string().optional(),
  summary: z.string().optional(),
  description: z.string().optional(),
  location: z.string().optional(),
  start: GoogleTime.optional(),
  end: GoogleTime.optional(),
  guestsCanInviteOthers: z.boolean().optional(),
  guestsCanSeeOtherGuests: z.boolean().optional(),
});
type GoogleEvent = z.infer<typeof GoogleEvent>;

type EventRow = typeof events.$inferSelect;
type Body = ReturnType<typeof googleBody>;

/** Google's word for a guest's answer. */
const RESPONSE = {
  "needs-action": "needsAction",
  yes: "accepted",
  no: "declined",
  maybe: "tentative",
} as const;

/**
 * The event's guests who have an email, as Google's attendees. Google's
 * update replaces the whole event, so every write carries them or they're
 * dropped from the invitation.
 */
async function attendeesOf(db: Database, eventId: string) {
  const guests = await db
    .select({
      id: eventGuests.id,
      email: eventGuests.email,
      name: eventGuests.name,
      answer: eventGuests.answer,
    })
    .from(eventGuests)
    .where(and(eq(eventGuests.eventId, eventId), isNotNull(eventGuests.email)))
    .orderBy(asc(eventGuests.addedAt), asc(eventGuests.id));
  return guests.map((g) => ({
    id: g.id,
    email: g.email!,
    displayName: g.name,
    responseStatus: RESPONSE[g.answer as keyof typeof RESPONSE],
  }));
}

const Copy = GoogleEvent.partial({ id: true }).extend({
  /** Names this version of it: another one means something changed. */
  etag: z.string().optional(),
  attendees: z
    .array(
      z.object({ email: z.string(), responseStatus: z.string().optional() }),
    )
    .optional(),
});

/** Google's copy of the event, also a deleted one, or null when it never had one there. */
async function readAnyCopy(
  db: Database,
  deps: GoogleDeps,
  googleCalendarId: string,
  googleId: string,
) {
  try {
    return await request(db, deps, eventUrl(googleCalendarId, googleId), Copy);
  } catch (error) {
    if (!isGone(error)) throw error;
    return null;
  }
}

/** Google's copy of the event, or null when it has none there. */
async function readCopy(...where: Parameters<typeof readAnyCopy>) {
  const copy = await readAnyCopy(...where);
  return copy?.status === "cancelled" ? null : copy;
}

const answersIn = (copy: Awaited<ReturnType<typeof readCopy>>) =>
  new Map(
    (copy?.attendees ?? []).flatMap((a) =>
      a.responseStatus
        ? [[a.email.toLowerCase(), a.responseStatus] as const]
        : [],
    ),
  );

/** What each guest has answered in Google's copy of the event, by email. */
export async function answersOnGoogle(
  db: Database,
  deps: GoogleDeps,
  googleCalendarId: string,
  googleId: string,
) {
  // With no copy yet, every guest is new to Google.
  return answersIn(await readCopy(db, deps, googleCalendarId, googleId));
}

/** HQ's event as Google's copy should be. */
export function googleBody(event: EventRow, timeZone: string) {
  // An all-day event's dates are the chapter's; Google's end date is the day
  // after its last, as HQ's end is midnight after it.
  const day = (d: Date) => {
    const local = new TZDate(d, timeZone);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`;
  };
  return {
    id: googleEventId(event.id),
    status: "confirmed",
    summary: event.title,
    description: event.description,
    location: event.locations.map((l) => l.text).join(", "),
    start: event.allDay
      ? { date: day(event.startsAt) }
      : { dateTime: event.startsAt.toISOString(), timeZone },
    end: event.allDay
      ? { date: day(event.endsAt) }
      : { dateTime: event.endsAt.toISOString(), timeZone },
    // The guest list changes only through HQ or a guest's own answer.
    guestsCanInviteOthers: false,
    // Guests don't get each other's names and addresses.
    guestsCanSeeOtherGuests: false,
  };
}

function sameTime(
  copy: { dateTime?: string; date?: string } | undefined,
  want: Body["start"],
): boolean {
  if ("date" in want) return copy?.date === want.date;
  return (
    copy?.dateTime !== undefined &&
    new Date(copy.dateTime).getTime() === new Date(want.dateTime).getTime()
  );
}

const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("base64url");

const timeKey = (t: { dateTime?: string; date?: string } | undefined) =>
  t?.date ?? (t?.dateTime ? new Date(t.dateTime).getTime() : null);

/** An event's details in Google, without its guests or their answers. */
const detailsHash = (copy: Omit<GoogleEvent, "id"> | Body) =>
  hash([
    copy.summary ?? "",
    copy.description ?? "",
    copy.location ?? "",
    timeKey(copy.start),
    timeKey(copy.end),
    copy.guestsCanInviteOthers === false,
  ]);

/** What a write tells the guests: the details, and who's invited. */
const sentHash = (body: Body, guests: { email: string }[]) =>
  hash([detailsHash(body), guests.map((g) => g.email.toLowerCase()).sort()]);

/** What HQ last sent of the event, and what Google answered, if a write was confirmed. */
async function lastWrite(db: Database, eventId: string) {
  const [row] = await db
    .select({
      sentHash: googleEventCopies.sentHash,
      returnedHash: googleEventCopies.returnedHash,
    })
    .from(googleEventCopies)
    .where(eq(googleEventCopies.eventId, eventId));
  return row;
}

/** Whether Google's copy says what HQ would send. */
function matches(copy: Omit<GoogleEvent, "id">, want: Body): boolean {
  return (
    copy.status !== "cancelled" &&
    (copy.summary ?? "") === want.summary &&
    (copy.description ?? "") === want.description &&
    (copy.location ?? "") === want.location &&
    sameTime(copy.start, want.start) &&
    sameTime(copy.end, want.end) &&
    copy.guestsCanInviteOthers === false
  );
}

/**
 * Whether Google's copy already has everything a write would send, guests and
 * answers included, as after a write whose answer never came.
 */
function hasAll(
  copy: z.infer<typeof Copy>,
  want: Body,
  guests: InvitingBody["attendees"],
): boolean {
  const answers = answersIn(copy);
  return (
    matches(copy, want) &&
    (copy.attendees ?? []).length === guests.length &&
    guests.every((g) => answers.get(g.email.toLowerCase()) === g.responseStatus)
  );
}

async function copyOf(db: Database, eventId: string) {
  const [copy] = await db
    .select({ googleCalendarId: googleEventCopies.googleCalendarId })
    .from(googleEventCopies)
    .where(eq(googleEventCopies.eventId, eventId));
  return copy?.googleCalendarId ?? null;
}

async function recordCopy(
  db: Database,
  eventId: string,
  googleCalendarId: string | null,
) {
  if (googleCalendarId === null) {
    await db
      .delete(googleEventCopies)
      .where(eq(googleEventCopies.eventId, eventId));
    return;
  }
  await db
    .insert(googleEventCopies)
    .values({ eventId, googleCalendarId })
    .onConflictDoUpdate({
      target: googleEventCopies.eventId,
      set: { googleCalendarId },
    });
}

/** Forgets every copy on a calendar that's gone from Google. */
async function forgetCalendar(db: Database, googleCalendarId: string) {
  for (const table of [googleEventCopies, googleCopyWrites]) {
    await db.delete(table).where(eq(table.googleCalendarId, googleCalendarId));
  }
  await forgetMissing(db, googleCalendarId);
}

/** Google has the calendar after all, or it's settled that it doesn't. */
const forgetMissing = (db: Database, googleCalendarId: string) =>
  db
    .delete(googleCalendarsMissing)
    .where(eq(googleCalendarsMissing.googleCalendarId, googleCalendarId));

const noteOf = (eventId: string, googleCalendarId: string) =>
  and(
    eq(googleCopyWrites.eventId, eventId),
    eq(googleCopyWrites.googleCalendarId, googleCalendarId),
  );

/** Remembers that a copy of the event may be on this calendar, so the next sync looks there. */
async function noteCopy(
  db: Database,
  eventId: string,
  googleCalendarId: string,
  sendingUntil: Date | null = null,
) {
  const note = { eventId, googleCalendarId, sendingUntil };
  const save = db.insert(googleCopyWrites).values(note);
  if (!sendingUntil) return void (await save.onConflictDoNothing());
  await save.onConflictDoUpdate({
    target: [googleCopyWrites.eventId, googleCopyWrites.googleCalendarId],
    set: { sendingUntil },
  });
}

/** A write that's about to go out, and until when an earlier one there may still be on its way. */
type Sending = { until: Date; earlier: Date | null };

/** Forgets the event's notes that are settled, all but those on `except`. */
const forgetNotes = (db: Database, eventId: string, except: string[]) =>
  db
    .delete(googleCopyWrites)
    .where(
      and(
        eq(googleCopyWrites.eventId, eventId),
        notSending(),
        notInArray(googleCopyWrites.googleCalendarId, except),
      ),
    );

/** Notes that a write is about to go to this calendar. */
async function noteSending(
  db: Database,
  eventId: string,
  googleCalendarId: string,
): Promise<Sending> {
  const [before] = await db
    .select({ until: googleCopyWrites.sendingUntil })
    .from(googleCopyWrites)
    .where(noteOf(eventId, googleCalendarId));
  const until = new Date(now().getTime() + SENDING_MS);
  await noteCopy(db, eventId, googleCalendarId, until);
  return { until, earlier: before?.until ?? null };
}

/**
 * Notes that a write is over. An earlier one Google never answered may still
 * land, so its time stays, and a newer one's note is left to it.
 */
async function noteEnded(
  db: Database,
  eventId: string,
  googleCalendarId: string,
  { until, earlier }: Sending,
  confirmed: boolean,
) {
  const own = and(
    noteOf(eventId, googleCalendarId),
    eq(googleCopyWrites.sendingUntil, until),
  );
  const stillGoing = earlier !== null && earlier > now();
  if (confirmed && !stillGoing) {
    await db.delete(googleCopyWrites).where(own);
  } else {
    await db
      .update(googleCopyWrites)
      .set({ sendingUntil: stillGoing ? earlier : null })
      .where(own);
  }
}

/** Unless Google never answered, nothing is still on its way. */
const hasEnded = (error: unknown) =>
  error instanceof GoogleRequestFailed ||
  error instanceof GoogleUnavailable ||
  error instanceof GoogleBadResponse ||
  error instanceof Waiting;

const notSending = () =>
  or(
    isNull(googleCopyWrites.sendingUntil),
    lte(googleCopyWrites.sendingUntil, now()),
  );

/** Google refused, and would again: it isn't a limit, or Google being down. */
const staysRefused = (error: unknown) =>
  error instanceof GoogleNeedsPermission || refusedForGood(error);

/** Whether Google has a copy of the event on this calendar. */
const isThere = async (
  db: Database,
  deps: Deps,
  googleCalendarId: string,
  googleId: string,
) => (await readCopy(db, deps, googleCalendarId, googleId)) !== null;

/** A write Google accepted, as the hashes HQ keeps of it. */
type Written = { sentHash: string; returnedHash: string };

const rememberWrite = (db: Database, eventId: string, written: Written) =>
  db
    .update(googleEventCopies)
    .set(written)
    .where(eq(googleEventCopies.eventId, eventId));

/** What a write found when it asked HQ again, just before going out. */
type Ready = "ready" | "cancelled" | "changed";

/**
 * Sends a write that can put a copy of the event on `place`. The copy is noted
 * first, then HQ is asked again whether the event still belongs there with the
 * same details, so a calendar that's opening either sees the note or is seen here. A private
 * calendar is written to only once Google says it is private.
 */
async function sendTo(
  db: Database,
  deps: Deps,
  eventId: string,
  place: GooglePlace & { googleCalendarId: string },
  makingCalendar: boolean,
  isCurrent: (event: EventRow) => boolean,
  /** Answers with what was written, unless it only moved the copy. */
  send: () => Promise<Written | void>,
): Promise<Ready> {
  const { googleCalendarId } = place;
  const sending = await noteSending(db, eventId, googleCalendarId);
  let mayBeGoing = false;
  let confirmed = false;
  try {
    const [event] = await db
      .select()
      .from(events)
      .where(eq(events.id, eventId));
    if (!event || event.cancelledAt) return "cancelled";
    const still = await placeInGoogle(db, event);
    if (
      still?.googleCalendarId !== googleCalendarId ||
      still.isPublic !== place.isPublic ||
      !isCurrent(event)
    ) {
      return "changed";
    }
    if (!place.isPublic) {
      if (place.calendarId && !makingCalendar) {
        await refuseWhileSharingChanges(db, place.calendarId);
      }
      if (await isPublicInGoogle(db, deps, googleCalendarId)) {
        await makePrivate(db, deps, googleCalendarId);
      }
    }
    mayBeGoing = true;
    const written = await send();
    await recordCopy(db, eventId, googleCalendarId);
    if (written) await rememberWrite(db, eventId, written);
    mayBeGoing = false;
    confirmed = true;
    return "ready";
  } catch (error) {
    mayBeGoing &&= !hasEnded(error);
    throw error;
  } finally {
    if (!mayBeGoing) {
      await noteEnded(db, eventId, googleCalendarId, sending, confirmed);
    }
  }
}

/** Throws while another delivery is making this calendar public or private. The write is tried again soon. */
async function refuseWhileSharingChanges(db: Database, calendarId: string) {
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

/**
 * Finds the event's copy when it may be on more calendars than HQ's record
 * says, keeps the one where it belongs, or else the recorded one, and removes
 * the rest. Answers where it is.
 */
async function settleCopies(
  db: Database,
  deps: Deps,
  eventId: string,
  recorded: string | null,
  belongsOn: string,
): Promise<string | null> {
  const noted = await db
    .select({ id: googleCopyWrites.googleCalendarId })
    .from(googleCopyWrites)
    .where(eq(googleCopyWrites.eventId, eventId));
  if (!noted.length) return recorded;
  const googleId = googleEventId(eventId);
  const found: string[] = [];
  const hidden: string[] = [];
  for (const id of new Set([
    ...(recorded ? [recorded] : []),
    ...noted.map((n) => n.id),
  ])) {
    if (await isThere(db, deps, id, googleId)) found.push(id);
    else if (await noteIfHidden(db, deps, eventId, id)) hidden.push(id);
  }
  const kept = found.includes(belongsOn) ? belongsOn : (found[0] ?? null);
  for (const id of found) {
    if (id === kept) continue;
    // The guests keep the copy that stays, so they hear nothing of this one.
    if (!(await takeOff(db, deps, eventId, id, false))) hidden.push(id);
  }
  // Another copy than the recorded one says nothing of what HQ last sent.
  if (kept !== recorded) await recordCopy(db, eventId, null);
  await recordCopy(db, eventId, kept);
  // The kept copy's note stays until a write there is confirmed. If this
  // delivery fails before that, the next one still knows of the earlier write.
  await forgetNotes(db, eventId, kept ? [...hidden, kept] : hidden);
  return kept;
}

type SyncOptions = {
  /** The guest whose answer someone just changed in HQ. */
  answeredGuestId?: string;
  /** Called by the row that's making the event's calendar. */
  makingCalendar?: boolean;
};

/** Google has a copy that wasn't there when HQ looked. */
class CopyAppeared extends GoogleRequestFailed {
  constructor() {
    super(409, "duplicate");
    this.name = "CopyAppeared";
  }
}

/** What HQ read isn't what Google has anymore. */
const isOutOfDate = (error: unknown) =>
  error instanceof CopyAppeared ||
  (error instanceof GoogleRequestFailed && error.status === 412);

// A change saved while Google answers starts the event over, this many times
// at most before the row is tried again later.
const PASSES = 5;

/**
 * Brings one event's Google copy in line with HQ, in a step named with
 * `prefix`. A copy on another calendar is moved, so it keeps its identity and
 * its guests; a copy of an event that's cancelled, gone from HQ, or on no
 * calendar, is deleted. It starts from where the copy is each time, so a retry
 * after a failure half way never leaves a second one, and a public calendar
 * only ever gets the event as it is now.
 */
async function syncEvent(
  db: Database,
  deps: Deps,
  step: Step,
  eventId: string,
  prefix = "",
  options: SyncOptions = {},
): Promise<void> {
  await step(`${prefix}sync`, async () => {
    try {
      for (let pass = 0; pass < PASSES; pass++) {
        try {
          if (await syncOnce(db, deps, eventId, options)) return;
        } catch (error) {
          // Google's copy changed since it was read, so it's read again.
          if (!isOutOfDate(error)) throw error;
        }
      }
      throw new Error("The event kept changing while Google was answering.");
    } catch (error) {
      if (
        !(error instanceof GoogleConnectionBroken) &&
        !(error instanceof CalendarComing)
      ) {
        await leavePublic(db, deps, eventId);
      }
      throw error;
    }
  });
}

/**
 * Brings several events in line, each in its own step. One that fails doesn't
 * hold up the rest: its error is thrown after them. Those the delivery has no
 * time for carry on in the next one. The ones that aren't bound for a public
 * calendar go first, since they may have to leave one, and among each kind
 * those not tried yet, so ones that keep failing never keep others waiting.
 */
async function syncEach(
  db: Database,
  deps: Deps,
  step: Step,
  eventIds: string[],
  options?: SyncOptions,
): Promise<void> {
  const failed: unknown[] = [];
  const sync = async (eventId: string) => {
    try {
      await syncEvent(db, deps, step, eventId, `event:${eventId}:`, options);
    } catch (error) {
      // No other could go through either.
      if (error instanceof GoogleConnectionBroken) throw error;
      failed.push(error);
    }
  };
  const first: string[] = [];
  const last: string[] = [];
  for (const id of eventIds) {
    const [event] = await db.select().from(events).where(eq(events.id, id));
    const place = event && (await placeInGoogle(db, event));
    (place?.isPublic ? last : first).push(id);
  }
  try {
    for (const ids of [first, last]) {
      const triedBefore: string[] = [];
      for (const id of ids) {
        stopIfOutOfTime();
        let isNew = false as boolean;
        await step(`event:${id}:tried`, async () => {
          isNew = true;
        });
        if (isNew) await sync(id);
        else triedBefore.push(id);
      }
      for (const id of triedBefore) {
        stopIfOutOfTime();
        await sync(id);
      }
    }
  } catch (error) {
    if (!(error instanceof OutOfTime)) throw error;
    failed.push(error);
  }
  if (failed.length > 0) throw toThrow(failed);
}

/** The event's calendar is about to be made in Google, so it waits where it is. */
class CalendarComing extends Waiting {}

/** Whether making this calendar is queued and hasn't been tried yet, or only waits out one 5xx. */
const isComing = async (db: Database, { calendarId }: GooglePlace) =>
  (await db.$count(
    outbox,
    and(
      isNull(outbox.doneAt),
      or(
        isNull(outbox.lastError),
        and(lte(outbox.attempts, 1), sql`${WAITED} = any(${outbox.doneSteps})`),
      ),
      calendarId === null
        ? eq(outbox.kind, PRIVATE_CALENDAR_KIND)
        : and(
            eq(outbox.kind, CALENDAR_KIND),
            sql`${outbox.payload}->>'calendarId' = ${calendarId}`,
          ),
    ),
  )) > 0;

/** One pass of `syncEvent`. False when HQ changed meanwhile, so it starts over. */
async function syncOnce(
  db: Database,
  deps: Deps,
  eventId: string,
  { answeredGuestId, makingCalendar = false }: SyncOptions,
): Promise<boolean> {
  const googleId = googleEventId(eventId);
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  const target = event ? await placeInGoogle(db, event) : null;
  const recorded = await copyOf(db, eventId);
  const notes = await db
    .select({ id: googleCopyWrites.googleCalendarId })
    .from(googleCopyWrites)
    .where(eq(googleCopyWrites.eventId, eventId));
  const noted = new Set(notes.map((n) => n.id));

  if (!event || !target || event.cancelledAt) {
    const on = new Set([
      ...(recorded ? [recorded] : []),
      ...noted,
      // The daily check can find a cancelled event's copy where it belonged.
      ...(event?.cancelledAt && !recorded && target?.googleCalendarId
        ? [target.googleCalendarId]
        : []),
    ]);
    const hidden: string[] = [];
    for (const id of on) {
      // Google tells its guests it's off, and says nothing when it's already
      // gone.
      if (!(await takeOff(db, deps, eventId, id, true))) hidden.push(id);
    }
    await recordCopy(db, eventId, null);
    await forgetNotes(db, eventId, hidden);
    return true;
  }

  const destination = target.googleCalendarId;
  if (!destination) {
    // Only the calendar's own row makes it, on the next delivery, and puts
    // its events in as it does. That delivery is asked for once, when this
    // queues the row and the account works, so a calendar that can't be
    // made never keeps asking.
    const queued = await target.queueCreate();
    if (
      queued &&
      (await getGoogleConnection(db, "calendar", deps.env))?.status ===
        "connected"
    ) {
      await deliverSoon(deps.qstash);
    }
    const why = "The event's calendar isn't in Google yet.";
    throw queued || (await isComing(db, target))
      ? new CalendarComing(why)
      : new Waiting(why);
  }
  const place = { ...target, googleCalendarId: destination };

  const { timeZone } = await getChapterSettings(db);
  const details = googleBody(event, timeZone);
  const isCurrent = (now: EventRow) =>
    JSON.stringify(googleBody(now, timeZone)) === JSON.stringify(details);
  const current = await settleCopies(db, deps, eventId, recorded, destination);
  /**
   * The event as Google should have it, with the answers it holds on
   * `calendar`, and whether its guests have nothing new to hear: that copy is
   * still as HQ last sent it, or already has all of this from a write HQ noted
   * and doesn't know went through. Without that note someone typed the same into
   * Google, and the guests may not have been told.
   */
  const readyFor = async (calendar: string) => {
    const found = await readAnyCopy(db, deps, calendar, googleId);
    const isDeleted = found?.status === "cancelled";
    const copy = isDeleted ? null : found;
    const kept = answersIn(copy);
    const attendees = (await attendeesOf(db, eventId)).map(
      ({ id, ...guest }) => ({
        ...guest,
        // Guests answer in Google, so what it holds stands unless HQ just changed it.
        responseStatus:
          (id === answeredGuestId ? undefined : kept.get(guest.email)) ??
          guest.responseStatus,
      }),
    );
    const last = await lastWrite(db, eventId);
    // A copy that was just moved here came with what was written to it before.
    const mayBeWritten =
      noted.has(calendar) || (current !== null && noted.has(current));
    const told =
      copy !== null &&
      ((mayBeWritten && hasAll(copy, details, attendees)) ||
        (answeredGuestId === undefined &&
          last?.sentHash === sentHash(details, attendees) &&
          last.returnedHash === detailsHash(copy)));
    return {
      body: { ...details, attendees },
      told,
      etag: copy?.etag,
      isDeleted,
      isMissing: found === null,
    };
  };

  let told = false;
  if (current && current !== destination) {
    // Bound for a public calendar, it gets its details before anyone can read
    // it there. Bound for a private one, it gets them after.
    if (place.isPublic) {
      const before = await readyFor(current);
      const [still] = await db
        .select()
        .from(events)
        .where(eq(events.id, eventId));
      // Cancelled while Google was answering: writing would invite its guests
      // again.
      if (!still || still.cancelledAt) return true;
      if (!isCurrent(still)) return false;
      // With no copy there anymore, the guests hear of it from the one made next.
      told =
        before.told ||
        (await updateCopy(
          db,
          deps,
          eventId,
          current,
          before.body,
          before.etag,
        ));
    }
    const moved = await sendTo(
      db,
      deps,
      eventId,
      place,
      makingCalendar,
      isCurrent,
      () => moveCopy(db, deps, eventId, current, place),
    );
    if (moved === "cancelled") return true;
    if (moved === "changed") return false;
  }

  const last = await readyFor(destination);
  const written = await sendTo(
    db,
    deps,
    eventId,
    place,
    makingCalendar,
    isCurrent,
    // The guests hear of each change once.
    () =>
      writeEvent(db, deps, destination, last.body, !told && !last.told, last),
  );
  if (written !== "ready") {
    // Writing a cancelled event would invite its guests again. A copy moved
    // just now still has to go.
    return written === "cancelled" && current === destination;
  }

  const [still] = await db.select().from(events).where(eq(events.id, eventId));
  return (
    still !== undefined &&
    !still.cancelledAt &&
    isCurrent(still) &&
    (await placeInGoogle(db, still))?.googleCalendarId === destination
  );
}

type InvitingBody = Body & {
  attendees: {
    email: string;
    displayName: string;
    responseStatus: string;
  }[];
};

const updatesTo = (tellGuests: boolean) =>
  `?sendUpdates=${tellGuests ? "all" : "none"}`;

const writtenAs = (body: InvitingBody, answer: Omit<GoogleEvent, "id">) => ({
  sentHash: sentHash(body, body.attendees),
  returnedHash: detailsHash(answer),
});

/**
 * With an `etag`, Google takes the write only while its copy is still that
 * version, so a guest who answers after HQ read the answers keeps theirs.
 */
async function replaceCopy(
  db: Database,
  deps: Deps,
  googleCalendarId: string,
  body: InvitingBody,
  tellGuests: boolean,
  { etag, once }: { etag?: string; once?: boolean } = {},
): Promise<Written> {
  const answer = await request(
    db,
    deps,
    eventUrl(googleCalendarId, body.id, updatesTo(tellGuests)),
    Copy,
    { method: "PUT", body, headers: etag ? { "If-Match": etag } : {}, once },
  );
  return writtenAs(body, answer);
}

/**
 * Replaces a copy that's there, telling its guests, and makes none when it
 * isn't. Answers whether it was there.
 */
async function updateCopy(
  db: Database,
  deps: Deps,
  eventId: string,
  googleCalendarId: string,
  body: InvitingBody,
  etag?: string,
): Promise<boolean> {
  const sending = await noteSending(db, eventId, googleCalendarId);
  try {
    const written = await replaceCopy(db, deps, googleCalendarId, body, true, {
      etag,
    });
    await rememberWrite(db, eventId, written);
  } catch (error) {
    if (hasEnded(error)) {
      await noteEnded(db, eventId, googleCalendarId, sending, false);
    }
    if (!isGone(error)) throw error;
    return false;
  }
  await noteEnded(db, eventId, googleCalendarId, sending, true);
  return true;
}

/**
 * Moves the event's copy, guests and all, from one calendar to another. A copy
 * leaving a public calendar for a private one goes even when Google won't move
 * it, since who can see it matters more than its guests' answers: it's taken off
 * the public one here, and written to its own next. A failure that may pass gets
 * one more try first, so a hiccup doesn't cost the answers.
 */
async function moveCopy(
  db: Database,
  deps: Deps,
  eventId: string,
  from: string,
  to: GooglePlace & { googleCalendarId: string },
  triedOnce = false,
): Promise<void> {
  const googleId = googleEventId(eventId);
  const drop = async () => {
    await takeOff(db, deps, eventId, from, false);
  };
  try {
    await request(
      db,
      deps,
      eventUrl(
        from,
        googleId,
        // The write after it tells the guests what changed.
        `/move?destination=${encodeURIComponent(to.googleCalendarId)}&sendUpdates=none`,
      ),
      Anything,
      { method: "POST" },
    );
  } catch (error) {
    // One is there already, so it's written over and this one goes.
    if (error instanceof GoogleRequestFailed && error.status === 409) {
      return drop();
    }
    if (!isGone(error)) {
      if (
        to.isPublic ||
        error instanceof GoogleConnectionBroken ||
        !(await isOpen(db, deps, from))
      ) {
        throw error;
      }
      if (!triedOnce && !staysRefused(error)) {
        return moveCopy(db, deps, eventId, from, to, true);
      }
      return drop();
    }
    // Not there to move, as when its calendar was deleted: it's written to its
    // calendar next.
    if (!(await isThere(db, deps, from, googleId))) {
      await noteIfHidden(db, deps, eventId, from);
      return;
    }
    // The calendar it's going to is missing. It stays where it is until that
    // one is made again, unless anyone could read it there (syncEvent).
    throw error;
  }
}

/**
 * Replaces Google's copy with `body`, or makes it under HQ's id when it isn't
 * there, so a repeat never makes a second copy. When told to, Google emails the
 * guests: an invitation to anyone new, and the change to everyone else.
 */
async function writeEvent(
  db: Database,
  deps: Deps,
  googleCalendarId: string,
  body: InvitingBody,
  tellGuests: boolean,
  {
    etag,
    isDeleted,
    isMissing,
  }: { etag?: string; isDeleted: boolean; isMissing: boolean },
): Promise<Written> {
  const put = (how: { etag?: string; once?: boolean }) =>
    replaceCopy(db, deps, googleCalendarId, body, tellGuests, how);
  // A deleted copy has a version too, but Google doesn't say whether it honors
  // one there, so HQ sends none. After a 5xx, asking again could then bring the
  // copy back twice and email the guests twice. It's asked once, and the next
  // delivery looks at what's there first.
  const bringBack = { once: true };
  if (!isMissing) {
    try {
      return await put(isDeleted ? bringBack : { etag });
    } catch (error) {
      if (!isGone(error)) throw error;
    }
  }
  try {
    const answer = await request(
      db,
      deps,
      calendarUrl(googleCalendarId, `/events${updatesTo(tellGuests)}`),
      Copy,
      { method: "POST", body },
    );
    return writtenAs(body, answer);
  } catch (error) {
    if (!(error instanceof GoogleRequestFailed && error.status === 409))
      throw error;
    // It's there now: a 5xx came after Google had made it, or an earlier write
    // landed late. The event starts over from that copy.
    if (await isThere(db, deps, googleCalendarId, body.id))
      throw new CopyAppeared();
    // Google keeps a deleted event's id, so that copy is brought back.
    return put(bringBack);
  }
}

const EventPayload = z.object({
  eventId: z.uuid(),
  guestId: z.uuid().optional(),
});

const GuestListsPayload = z.object({ eventIds: z.array(z.uuid()) });

/** Changes only this, so whatever else changed still reaches the guests from its own row. */
async function hideGuestList(db: Database, deps: Deps, eventId: string) {
  const on = await copyOf(db, eventId);
  if (!on) return;
  try {
    await request(
      db,
      deps,
      eventUrl(on, googleEventId(eventId), "?sendUpdates=none"),
      Anything,
      { method: "PATCH", body: { guestsCanSeeOtherGuests: false } },
    );
  } catch (error) {
    if (!isGone(error)) throw error;
  }
}

/** The handlers for the kinds server/calendars.ts queues. */
export function googleCalendarHandlers(deps: Deps = {}): Handlers {
  return {
    [CALENDAR_KIND]: createCalendar(deps),
    [PRIVATE_CALENDAR_KIND]: createPrivateCalendar(deps),
    [CALENDAR_NAME_KIND]: renameCalendar(deps),
    [CALENDAR_SHARING_KIND]: shareCalendar(deps),
    [CALENDAR_DELETE_KIND]: deleteCalendar(deps),
    [EVENT_KIND]: async ({ payload, step, db }) => {
      const { eventId } = EventPayload.parse(payload);
      await syncEvent(db, deps, step, eventId);
    },
    // A guest was added, removed or answered for: the same write.
    [GUEST_KIND]: async ({ payload, step, db }) => {
      const { eventId, guestId } = EventPayload.parse(payload);
      await syncEvent(db, deps, step, eventId, "guests:", {
        answeredGuestId: guestId,
      });
    },
    // The day's share of events to hide guests from each other on.
    [GUEST_LISTS_KIND]: async ({ payload, step, db }) => {
      const { eventIds } = GuestListsPayload.parse(payload);
      for (const eventId of eventIds) {
        await step(`event:${eventId}`, () => hideGuestList(db, deps, eventId));
      }
    },
  };
}

// The daily check.

const EventPage = z.object({
  // What HQ's account may do with the calendar.
  accessRole: z.string().optional(),
  items: z.array(GoogleEvent).default([]),
  nextPageToken: z.string().optional(),
});

async function listGoogleEvents(
  db: Database,
  deps: Deps,
  googleCalendarId: string,
  from?: Date,
): Promise<{ copies: GoogleEvent[]; isOwner: boolean }> {
  const copies: GoogleEvent[] = [];
  let isOwner = false;
  let pageToken: string | undefined;
  do {
    const query = new URLSearchParams({
      ...(from ? { timeMin: from.toISOString() } : {}),
      maxResults: "2500",
      ...(pageToken ? { pageToken } : {}),
    });
    const page = await request(
      db,
      deps,
      calendarUrl(googleCalendarId, `/events?${query}`),
      EventPage,
    );
    copies.push(...page.items);
    isOwner = page.accessRole === "owner";
    pageToken = page.nextPageToken;
  } while (pageToken);
  return { copies, isOwner };
}

/** Whether a write of the event to Google is still to come. */
const isQueued = async (db: Database, eventId: string) =>
  (await db.$count(
    outbox,
    and(
      eq(outbox.kind, EVENT_KIND),
      sql`${outbox.payload}->>'eventId' = ${eventId}`,
      isNull(outbox.doneAt),
    ),
  )) > 0;

// On how many days Google has to say it can't find a calendar before it counts
// as deleted.
const MISSING_DAYS = 3;

const todayInUtc = () => now().toISOString().slice(0, 10);

type Address = string | null;

/**
 * Whether a calendar Google does find, made by one account, says that another
 * it can't find is really gone: the same account made both, and HQ still acts as
 * it. Nothing was kept of who made the older ones, so those go together.
 */
const provesGone = (found: Address, missing: Address, connected: Address) =>
  missing === null
    ? found === null
    : found !== null &&
      connected !== null &&
      sameAddress(found, missing) &&
      sameAddress(connected, missing);

/**
 * Whether Google shows HQ, as its owner, a chapter calendar that `madeBy` made,
 * when that's the account HQ acts as.
 */
async function seesOneBy(db: Database, deps: Deps, madeBy: Address) {
  const connected = await connectedAddress(db, deps);
  const theirs = await db
    .select({ id: calendars.googleCalendarId, by: calendars.googleMadeBy })
    .from(calendars)
    .where(isNotNull(calendars.googleCalendarId));
  for (const { id, by } of theirs) {
    if (!provesGone(by, madeBy, connected)) continue;
    try {
      const { accessRole } = await request(
        db,
        deps,
        calendarUrl(id!, "/events?maxResults=1"),
        EventPage,
      );
      if (accessRole === "owner") return true;
    } catch (error) {
      if (!isGone(error)) throw error;
    }
  }
  return false;
}

type Kept = {
  /** Null for HQ's own private one, which has no calendar in HQ. */
  id: string | null;
  googleCalendarId: string | null;
  googleMadeBy: Address;
};

/**
 * Keeps the connected address as the maker of the calendars it owns: for the
 * ones from before that was kept, and for ones handed over to a new account,
 * where the old address would never be connected again. The ones without a maker
 * stay so while another without one can't be found, since only they can say that
 * it's gone.
 */
async function keepMaker(
  db: Database,
  owned: Kept[],
  missing: Kept[],
  connected: string,
) {
  const other = owned.filter(
    ({ googleMadeBy }) =>
      googleMadeBy === null || !sameAddress(googleMadeBy, connected),
  );
  if (other.length === 0) return;
  const needed =
    missing.some(({ googleMadeBy }) => googleMadeBy === null) ||
    // One deleted in HQ, still waiting to be deleted in Google.
    (await db.$count(
      outbox,
      and(
        eq(outbox.kind, CALENDAR_DELETE_KIND),
        isNull(outbox.doneAt),
        sql`${outbox.payload}->>'googleCalendarId' is not null`,
        sql`${outbox.payload}->>'googleMadeBy' is null`,
      ),
    )) > 0;
  for (const { id, googleCalendarId, googleMadeBy } of other) {
    if (googleMadeBy === null && needed) continue;
    if (id) {
      await db
        .update(calendars)
        .set({ googleMadeBy: connected })
        .where(
          and(
            eq(calendars.id, id),
            eq(calendars.googleCalendarId, googleCalendarId!),
          ),
        );
    } else {
      await db
        .insert(chapterSettings)
        .values({ name: PRIVATE_CALENDAR_BY_ROW, value: connected })
        .onConflictDoUpdate({
          target: chapterSettings.name,
          set: { value: connected },
        });
    }
  }
}

/** Notes that Google couldn't find this calendar today. */
async function noteMissing(db: Database, googleCalendarId: string) {
  const { days, lastOn } = googleCalendarsMissing;
  const [row] = await db
    .insert(googleCalendarsMissing)
    .values({ googleCalendarId, since: now(), days: 1, lastOn: todayInUtc() })
    .onConflictDoUpdate({
      target: googleCalendarsMissing.googleCalendarId,
      set: {
        days: sql`${days} + (${lastOn} < excluded.last_on)::int`,
        lastOn: sql`excluded.last_on`,
      },
    })
    .returning();
  return row!;
}

/** Tells the members who manage calendars, once for each `key`. */
async function tellCalendarManagers(
  db: Database,
  deps: Deps,
  {
    key,
    text,
    subject,
    href,
    googleHref = href,
  }: Record<"key" | "subject" | "href", string> & {
    text: TextPart[];
    /** Where it leads the ones who can also manage HQ's Google connection. */
    googleHref?: string;
  },
) {
  const queued = await db.transaction(async (tx) => {
    const managers = [...(await holdersOf(tx, "manage-calendars"))];
    const google = await holdersOf(tx, "manage-hqs-google-connection");
    const notice = {
      key: `google-calendars-missing:${key}`,
      category: "system",
      kind: "google-calendars-missing",
      icon: "calendar-x",
      text,
      email: { subject },
    } as const;
    await sendNotificationToMembers(
      tx,
      managers.filter((id) => google.has(id)),
      { ...notice, href: googleHref },
    );
    await sendNotificationToMembers(
      tx,
      managers.filter((id) => !google.has(id)),
      { ...notice, href },
    );
    return queuedWorkIn(tx);
  });
  if (queued) await deliverSoon(deps.qstash);
}

/** Runs a step at once, for the repairs the daily check makes itself. */
const atOnce: Step = (_name, fn) => fn();

/**
 * Compares each chapter calendar's recent and upcoming events in Google with
 * HQ's, and puts back whatever differs: a copy changed or deleted in Google,
 * one on the wrong calendar, and events HQ doesn't have. A calendar only some
 * people can see is made private again if Google lets anyone read it. A repair
 * that fails is left to the outbox, which retries it.
 *
 * A calendar deleted in Google is queued to be made again, and the members who
 * manage calendars are told, since everyone who added it has the old one. "Not
 * found" also means that the account can't see it, and Google says to ask
 * again, so that counts as deleted only once Google has said it on three days,
 * while HQ's account is the one that made it and still owns another calendar it
 * made. Otherwise the account is the likelier trouble, and nothing is made.
 */
export async function checkGoogleCalendars(
  db: Database,
  deps: Deps = {},
): Promise<{ repaired: number; queued: number }> {
  const result = { repaired: 0, queued: 0 };
  if (!(await googleCalendarsOn(db))) return result;
  const today = todayInUtc();

  const unmade = await db
    .select({ id: calendars.id })
    .from(calendars)
    .where(
      and(
        isNull(calendars.googleCalendarId),
        isNull(calendars.subscribedGoogleId),
      ),
    );
  for (const { id } of unmade) {
    await queueCalendarCreate(db, id, today);
    result.queued++;
  }

  const from = new Date(now().getTime() - CHECK_FROM_MS);
  const settings = await getChapterSettings(db);
  const { timeZone } = settings;
  const recent = await db.select().from(events).where(gt(events.endsAt, from));
  const copied = new Map(
    recent.length === 0
      ? []
      : (
          await db
            .select()
            .from(googleEventCopies)
            .where(
              inArray(
                googleEventCopies.eventId,
                recent.map((e) => e.id),
              ),
            )
        ).map((c) => [c.eventId, c] as const),
  );
  // Where each recent HQ event belongs in Google, by Google's event id.
  const belongs = new Map<string, { event: EventRow; on: string | null }>();
  for (const event of recent) {
    // A cancelled one belongs on none, so a copy found anywhere is removed.
    const target = event.cancelledAt ? null : await placeInGoogle(db, event);
    belongs.set(googleEventId(event.id), {
      event,
      on: target?.googleCalendarId ?? null,
    });
  }

  const chapterCalendars = await db
    .select({
      id: calendars.id,
      name: calendars.name,
      googleCalendarId: calendars.googleCalendarId,
      googleMadeBy: calendars.googleMadeBy,
    })
    .from(calendars)
    .where(isNotNull(calendars.googleCalendarId));
  const ownId = await privateCalendarId(db);
  const [ownBy] = await db
    .select({ value: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, PRIVATE_CALENDAR_BY_ROW));
  const made = [
    ...chapterCalendars,
    // HQ's own private one has no calendar in HQ.
    ...(ownId
      ? [
          {
            id: null,
            name: appName(settings),
            googleCalendarId: ownId,
            googleMadeBy: ownBy?.value ?? null,
          },
        ]
      : []),
  ];
  const invited = Map.groupBy(
    await db
      .select({ eventId: eventGuests.eventId, email: eventGuests.email })
      .from(eventGuests)
      .where(isNotNull(eventGuests.email)),
    (g) => g.eventId,
  );
  /** Google's copy says what HQ sent, or has only been tidied by Google since. */
  const upToDate = (copy: GoogleEvent, event: EventRow) => {
    const body = googleBody(event, timeZone);
    if (matches(copy, body)) return true;
    const last = copied.get(event.id);
    const guests = (invited.get(event.id) ?? []).map((g) => ({
      email: g.email!,
    }));
    return (
      last?.sentHash === sentHash(body, guests) &&
      last.returnedHash === detailsHash(copy)
    );
  };
  const seen = new Set<string>();
  const repair = new Set<string>();
  const guestsToHide: EventRow[] = [];
  const strays: { googleCalendarId: string; googleId: string }[] = [];
  /** Queues a deleted one to be made again, with its events written into it. */
  const makeAgain = async (calendar: (typeof made)[number]) => {
    const googleCalendarId = calendar.googleCalendarId!;
    // Unless something else has given it another one meanwhile.
    const released = calendar.id
      ? await db
          .update(calendars)
          .set({ googleCalendarId: null, googleMadeBy: null })
          .where(
            and(
              eq(calendars.id, calendar.id),
              eq(calendars.googleCalendarId, googleCalendarId),
            ),
          )
          .returning({ id: calendars.id })
      : await db
          .delete(chapterSettings)
          .where(
            and(
              eq(chapterSettings.name, PRIVATE_CALENDAR_ROW),
              eq(chapterSettings.value, googleCalendarId),
            ),
          )
          .returning({ id: chapterSettings.name });
    if (released.length === 0) return;
    await forgetCalendar(db, googleCalendarId);
    if (calendar.id) await queueCalendarCreate(db, calendar.id, today);
    else {
      await db
        .delete(chapterSettings)
        .where(eq(chapterSettings.name, PRIVATE_CALENDAR_BY_ROW));
      await queuePrivateCalendarCreate(db, today);
    }
    result.queued++;
    // Nobody has HQ's own private one in their calendar.
    if (!calendar.id) return;
    await tellCalendarManagers(db, deps, {
      key: googleCalendarId,
      text: [
        { text: calendar.name, bold: true },
        {
          text: " was gone from Google, so HQ made it again. Anyone who had added it to their own calendar has the old one, which won't change anymore. Ask them to add it again.",
        },
      ],
      subject: `${calendar.name} has to be added again in Google Calendar`,
      href: `/settings/chapter/calendars/${calendar.id}`,
    });
  };
  type Missing = (typeof made)[number] & { since: Date; days: number };
  const missing: Missing[] = [];
  const found: typeof made = [];
  /** Those HQ's account is shown as their owner. */
  const owned: typeof made = [];
  for (const calendar of made) {
    const googleCalendarId = calendar.googleCalendarId!;
    let copies: GoogleEvent[];
    let isOwner: boolean;
    try {
      // A name changed while HQ wasn't keeping Google in step.
      const { summary } = await request(
        db,
        deps,
        calendarUrl(googleCalendarId),
        CalendarAnswer,
      );
      if (summary !== calendar.name) {
        await request(db, deps, calendarUrl(googleCalendarId), Anything, {
          method: "PATCH",
          body: { summary: calendar.name },
        });
        result.repaired++;
      }
      if (
        !(calendar.id && (await isForEveryone(db, calendar.id))) &&
        (await isPublicInGoogle(db, deps, googleCalendarId))
      ) {
        if (calendar.id) {
          await matchSharing(db, deps, calendar.id, googleCalendarId);
        } else {
          await makePrivate(db, deps, googleCalendarId);
        }
        result.repaired++;
      }
      ({ copies, isOwner } = await listGoogleEvents(
        db,
        deps,
        googleCalendarId,
        from,
      ));
    } catch (error) {
      // Everything waits for the account to be connected again.
      if (error instanceof GoogleConnectionBroken) return result;
      if (!isGone(error)) throw error;
      if (wasDeleted(error)) {
        await makeAgain(calendar);
      } else {
        const { since, days } = await noteMissing(db, googleCalendarId);
        missing.push({ ...calendar, since, days });
      }
      continue;
    }
    found.push(calendar);
    // Google may show one that's public to any account.
    if (isOwner) owned.push(calendar);
    await forgetMissing(db, googleCalendarId);
    for (const copy of copies) {
      if (copy.status === "cancelled") continue;
      const hq = belongs.get(copy.id);
      if (!hq) {
        strays.push({ googleCalendarId, googleId: copy.id });
      } else if (hq.on !== googleCalendarId) {
        // HQ's record may say it's elsewhere or nowhere, so where it was
        // found is noted for the repair to look at.
        await noteCopy(db, hq.event.id, googleCalendarId);
        repair.add(hq.event.id);
      } else {
        seen.add(copy.id);
        if (!upToDate(copy, hq.event)) {
          repair.add(hq.event.id);
        } else if (
          copy.guestsCanSeeOtherGuests !== false &&
          invited.has(hq.event.id)
        ) {
          guestsToHide.push(hq.event);
        }
      }
    }
  }
  const connected = await connectedAddress(db, deps);
  // HQ's own private one is never enough by itself.
  const isReallyGone = (gone: Missing) =>
    owned.some(
      ({ id, googleMadeBy }) =>
        id && provesGone(googleMadeBy, gone.googleMadeBy, connected),
    );
  const unexplained: Missing[] = [];
  for (const calendar of missing) {
    if (calendar.days < MISSING_DAYS) continue;
    if (isReallyGone(calendar)) await makeAgain(calendar);
    else unexplained.push(calendar);
  }
  if (unexplained.length > 0) {
    const first = unexplained.reduce((a, b) => (b.since < a.since ? b : a));
    // The ones it finds may be in another account.
    const some = found.length > 0;
    const which = some ? "some of its calendars" : "any of its calendars";
    await tellCalendarManagers(db, deps, {
      key: `all:${first.since.toISOString()}`,
      text: [
        {
          text: `HQ can't find ${which} in Google, so changes to ${some ? "their events" : "events"} don't show there. An admin can check that the right calendar account is connected, in Settings, under Google connection.`,
        },
      ],
      subject: `HQ can't find ${some ? which : "its calendars"} in Google`,
      href: "/settings/chapter/calendars",
      googleHref: GOOGLE_PAGE,
    });
  }
  if (connected) await keepMaker(db, owned, missing, connected);
  const notFound = new Set(missing.map((c) => c.googleCalendarId));
  // Copies missing from their calendar, or left behind on another one. Nothing
  // can be said of the copies on a calendar Google can't find.
  for (const [googleId, { event, on }] of belongs) {
    if (on && notFound.has(on)) continue;
    if (!seen.has(googleId) && (on || copied.has(event.id))) {
      repair.add(event.id);
    }
  }

  const stillMissing = new Set(
    (
      await db
        .select({ id: googleCalendarsMissing.googleCalendarId })
        .from(googleCalendarsMissing)
    ).map((m) => m.id),
  );
  // Copies whose write was never confirmed, however long ago the event was.
  for (const { eventId, googleCalendarId } of await db
    .select()
    .from(googleCopyWrites)
    .where(notSending())) {
    // Nothing can be done there until Google finds the calendar.
    if (!stillMissing.has(googleCalendarId)) repair.add(eventId);
  }

  for (const eventId of repair) {
    try {
      await syncEvent(db, deps, atOnce, eventId);
      result.repaired++;
    } catch (error) {
      if (error instanceof GoogleConnectionBroken) return result;
      // One row waits for the permission, however many days that takes.
      if (
        error instanceof GoogleNeedsPermission &&
        (await isQueued(db, eventId))
      ) {
        continue;
      }
      // Its calendar isn't made yet, or Google failed: the outbox tries.
      await queueEventSync(db, eventId);
      result.queued++;
    }
  }
  if (guestsToHide.length) {
    guestsToHide.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    // One row a day, however often the check runs.
    const queued = await queueSideEffect(db, {
      key: `${GUEST_LISTS_KIND}:${today}`,
      kind: GUEST_LISTS_KIND,
      payload: {
        eventIds: guestsToHide.slice(0, GUEST_LISTS_A_DAY).map((e) => e.id),
      },
    });
    if (queued) result.queued++;
  }
  for (const stray of strays) {
    try {
      await remove(db, deps, eventUrl(stray.googleCalendarId, stray.googleId));
      result.repaired++;
    } catch (error) {
      if (error instanceof GoogleConnectionBroken) return result;
      throw error;
    }
  }
  return result;
}

/** The daily task: the check, then a delivery for anything it queued. */
export function checkGoogleCalendarsDaily(deps: Deps = {}): DailyTask {
  return async ({ db, qstash }) => {
    const { queued } = await checkGoogleCalendars(db, deps);
    if (queued > 0) await deliverSoon(qstash);
  };
}
