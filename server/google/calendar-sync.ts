import { TZDate } from "@date-fns/tz";
import { and, asc, eq, gt, inArray, isNotNull, isNull } from "drizzle-orm";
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
  isForEveryone,
  mayBeOnGoogle,
  placeInGoogle,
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
  googleEventCopies,
} from "../db/schema.ts";
import type { DailyTask } from "../jobs/handlers.ts";
import type { QStashClient } from "../jobs/qstash.ts";
import {
  deliverSoon,
  queueSideEffect,
  Waiting,
  type Handler,
  type Handlers,
  type Step,
} from "../jobs/outbox.ts";
import {
  GoogleConnectionBroken,
  GoogleRequestFailed,
  googleRequest,
  type GoogleDeps,
} from "./client.ts";
import { getGoogleConnection } from "./tokens.ts";
import { googleUrl } from "./urls.ts";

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

/** Google's client options, and the QStash to ask for deliveries (tests pass a fake). */
type Deps = GoogleDeps & { qstash?: QStashClient | null };

const Anything = z.unknown();
const Made = z.object({ id: z.string().min(1) });
const CalendarAnswer = z.object({ summary: z.string().optional() });

/** Google's id for an HQ event: its id without hyphens, which is base32hex. */
export function googleEventId(eventId: string): string {
  return eventId.replaceAll("-", "").toLowerCase();
}

function calendarUrl(googleCalendarId: string, rest = ""): string {
  return `${API}/calendars/${encodeURIComponent(googleCalendarId)}${rest}`;
}

function eventUrl(googleCalendarId: string, googleId: string, rest = "") {
  return calendarUrl(googleCalendarId, `/events/${googleId}${rest}`);
}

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
  init: { method?: string; body?: unknown } = {},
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
      await moveOffBeforePublic(db, deps, googleCalendarId);
      await request(db, deps, calendarUrl(googleCalendarId, "/acl"), Made, {
        method: "POST",
        body: PUBLIC_RULE,
      });
    } else {
      // Google names the rule for "anyone" after its scope.
      await remove(db, deps, calendarUrl(googleCalendarId, "/acl/default"));
    }
    const still = await isForEveryone(db, calendarId);
    if (still === open) return;
    open = still;
  }
}

/** Moves every event that can't be on a public calendar off this one, however long ago it was. */
async function moveOffBeforePublic(
  db: Database,
  deps: Deps,
  googleCalendarId: string,
) {
  const on = await db
    .select({
      id: events.id,
      keepOffPublic: events.keepOffPublic,
      whoCanSee: events.whoCanSee,
    })
    .from(googleEventCopies)
    .innerJoin(events, eq(events.id, googleEventCopies.eventId))
    .where(eq(googleEventCopies.googleCalendarId, googleCalendarId));
  for (const event of on) {
    if (!mayBeOnGoogle(event, true)) {
      await syncEvent(db, deps, atOnce, event.id);
    }
  }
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
 * Makes the calendar in Google, public when it's for everyone in the
 * chapter, and records Google's id. Only this kind of row makes calendars,
 * one row per calendar, so a calendar is never made twice.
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
        const made = await request(db, deps, `${API}/calendars`, Made, {
          method: "POST",
          body: { summary: calendar.name, timeZone },
        });
        const saved = await db
          .update(calendars)
          .set({ googleCalendarId: made.id })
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
    for (const eventId of await eventsBelongingOn(db, calendarId)) {
      await syncEvent(db, deps, step, eventId, `event:${eventId}:`);
    }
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
        const made = await request(db, deps, `${API}/calendars`, Made, {
          method: "POST",
          body: { summary: appName(settings), timeZone: settings.timeZone },
        });
        await db
          .insert(chapterSettings)
          .values({ name: PRIVATE_CALENDAR_ROW, value: made.id })
          .onConflictDoNothing();
      });
    }
    const id = await privateCalendarId(db);
    if (!id) return;
    for (const event of await recentEvents(db)) {
      if (mayBeOnGoogle(event, true)) continue;
      if ((await placeInGoogle(db, event))?.googleCalendarId !== id) continue;
      await syncEvent(db, deps, step, event.id, `event:${event.id}:`);
    }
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
  googleCalendarId: z.string().nullable(),
  eventIds: z.array(z.uuid()),
});

/**
 * Moves the deleted calendar's events to where they belong now, then deletes
 * it from Google.
 */
function deleteCalendar(deps: Deps): Handler {
  return async ({ payload, step, db }) => {
    const { googleCalendarId, eventIds } = DeletePayload.parse(payload);
    for (const eventId of eventIds) {
      await syncEvent(db, deps, step, eventId, `event:${eventId}:`);
    }
    if (!googleCalendarId) return;
    await step("delete", () => remove(db, deps, calendarUrl(googleCalendarId)));
    await db
      .delete(googleEventCopies)
      .where(eq(googleEventCopies.googleCalendarId, googleCalendarId));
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

const Answers = z.object({
  status: z.string().optional(),
  attendees: z
    .array(
      z.object({ email: z.string(), responseStatus: z.string().optional() }),
    )
    .optional(),
});

/** What each guest has answered in Google's copy of the event, by email. */
export async function answersOnGoogle(
  db: Database,
  deps: GoogleDeps,
  googleCalendarId: string,
  googleId: string,
) {
  const answers = new Map<string, string>();
  try {
    const copy = await request(
      db,
      deps,
      eventUrl(googleCalendarId, googleId),
      Answers,
    );
    if (copy.status === "cancelled") return answers;
    for (const a of copy.attendees ?? []) {
      if (a.responseStatus)
        answers.set(a.email.toLowerCase(), a.responseStatus);
    }
  } catch (error) {
    // No copy yet: every guest is new to Google.
    if (!isGone(error)) throw error;
  }
  return answers;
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

/** Whether Google's copy says what HQ would send. */
function matches(copy: GoogleEvent, want: Body): boolean {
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

/**
 * Brings one event's Google copy in line with HQ, in steps named with
 * `prefix`. A copy on another calendar is moved, so it keeps its identity and
 * its guests; a copy of an event that's cancelled, gone from HQ, or on no
 * calendar, is deleted. Google emails the guests about what changed, unless
 * `tellGuests` is false.
 */
async function syncEvent(
  db: Database,
  deps: Deps,
  step: Step,
  eventId: string,
  prefix = "",
  {
    answeredGuestId,
    tellGuests = true,
  }: { answeredGuestId?: string; tellGuests?: boolean } = {},
): Promise<void> {
  const googleId = googleEventId(eventId);
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  const target = event ? await placeInGoogle(db, event) : null;
  const current = await copyOf(db, eventId);

  if (!event || !target || event.cancelledAt) {
    // A cancelled event may be in Google without a record, when a write got
    // there but failed before saying so.
    const on =
      current ?? (event?.cancelledAt ? target?.googleCalendarId : null);
    if (!on) return;
    await step(`${prefix}delete`, async () => {
      // Google tells its guests it's off, and says nothing when it's already
      // gone.
      await remove(db, deps, eventUrl(on, googleId, "?sendUpdates=all"));
      await recordCopy(db, eventId, null);
    });
    return;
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
      (await getGoogleConnection(db, "calendar"))?.status === "connected"
    ) {
      await deliverSoon(deps.qstash);
    }
    throw new Waiting("The event's calendar isn't in Google yet.");
  }

  if (current && current !== destination) {
    await step(`${prefix}move`, async () => {
      try {
        await request(
          db,
          deps,
          eventUrl(
            current,
            googleId,
            `/move?destination=${encodeURIComponent(destination)}`,
          ),
          Anything,
          { method: "POST" },
        );
        await recordCopy(db, eventId, destination);
      } catch (error) {
        // Not there to move, as when its calendar was deleted: it's written
        // to its calendar below.
        if (!isGone(error)) throw error;
        await recordCopy(db, eventId, null);
      }
    });
  }

  const { timeZone } = await getChapterSettings(db);
  await step(`${prefix}write`, async () => {
    const kept = await answersOnGoogle(db, deps, destination, googleId);
    const attendees = (await attendeesOf(db, eventId)).map(
      ({ id, ...guest }) => ({
        ...guest,
        // Guests answer in Google, so what it holds stands unless HQ just changed it.
        responseStatus:
          (id === answeredGuestId ? undefined : kept.get(guest.email)) ??
          guest.responseStatus,
      }),
    );
    // Cancelled while Google was answering: writing now would invite its
    // guests again.
    const [still] = await db
      .select({ cancelledAt: events.cancelledAt })
      .from(events)
      .where(eq(events.id, eventId));
    if (still?.cancelledAt) return;
    await writeEvent(
      db,
      deps,
      eventId,
      destination,
      { ...googleBody(event, timeZone), attendees },
      tellGuests,
    );
  });
}

/**
 * Replaces Google's copy with `body`, or makes it under HQ's id when it isn't
 * there, so a repeat never makes a second copy. Google emails the guests, when
 * told to: an invitation to anyone new, and the change to everyone else.
 */
async function writeEvent(
  db: Database,
  deps: Deps,
  eventId: string,
  googleCalendarId: string,
  body: Body & {
    attendees: {
      email: string;
      displayName: string;
      responseStatus: string;
    }[];
  },
  tellGuests: boolean,
) {
  const query = `?sendUpdates=${tellGuests ? "all" : "none"}`;
  const put = () =>
    request(db, deps, eventUrl(googleCalendarId, body.id) + query, Anything, {
      method: "PUT",
      body,
    });
  try {
    await put();
  } catch (error) {
    if (!isGone(error)) throw error;
    try {
      await request(
        db,
        deps,
        calendarUrl(googleCalendarId, "/events") + query,
        Made,
        { method: "POST", body },
      );
    } catch (inner) {
      // Google keeps a deleted event's id, so that copy is brought back.
      if (!(inner instanceof GoogleRequestFailed && inner.status === 409))
        throw inner;
      await put();
    }
  }
  await recordCopy(db, eventId, googleCalendarId);
}

const EventPayload = z.object({
  eventId: z.uuid(),
  guestId: z.uuid().optional(),
});

const GuestListsPayload = z.object({ eventIds: z.array(z.uuid()) });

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
        await syncEvent(db, deps, step, eventId, `event:${eventId}:`, {
          tellGuests: false,
        });
      }
    },
  };
}

// The daily check.

const EventPage = z.object({
  items: z.array(GoogleEvent).default([]),
  nextPageToken: z.string().optional(),
});

async function listGoogleEvents(
  db: Database,
  deps: Deps,
  googleCalendarId: string,
  from: Date,
): Promise<GoogleEvent[]> {
  const all: GoogleEvent[] = [];
  let pageToken: string | undefined;
  do {
    const query = new URLSearchParams({
      timeMin: from.toISOString(),
      maxResults: "2500",
      ...(pageToken ? { pageToken } : {}),
    });
    const page = await request(
      db,
      deps,
      calendarUrl(googleCalendarId, `/events?${query}`),
      EventPage,
    );
    all.push(...page.items);
    pageToken = page.nextPageToken;
  } while (pageToken);
  return all;
}

/** Runs a step at once, for the repairs the daily check makes itself. */
const atOnce: Step = (_name, fn) => fn();

/**
 * Compares each chapter calendar's recent and upcoming events in Google with
 * HQ's, and puts back whatever differs: a copy changed or deleted in Google,
 * one on the wrong calendar, and events HQ doesn't have. A calendar only some
 * people can see is made private again if Google lets anyone read it. A
 * calendar missing from Google is queued to be made, and a repair that fails is
 * left to the outbox, which retries it.
 */
export async function checkGoogleCalendars(
  db: Database,
  deps: Deps = {},
): Promise<{ repaired: number; queued: number }> {
  const result = { repaired: 0, queued: 0 };
  if (!(await googleCalendarsOn(db))) return result;
  const today = now().toISOString().slice(0, 10);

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
  const copied = new Set(
    recent.length === 0
      ? []
      : (
          await db
            .select({ eventId: googleEventCopies.eventId })
            .from(googleEventCopies)
            .where(
              inArray(
                googleEventCopies.eventId,
                recent.map((e) => e.id),
              ),
            )
        ).map((c) => c.eventId),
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
    })
    .from(calendars)
    .where(isNotNull(calendars.googleCalendarId));
  const ownId = await privateCalendarId(db);
  const made = [
    ...chapterCalendars,
    // HQ's own private one has no calendar in HQ.
    ...(ownId
      ? [{ id: null, name: appName(settings), googleCalendarId: ownId }]
      : []),
  ];
  const invited = new Set(
    (
      await db
        .selectDistinct({ eventId: eventGuests.eventId })
        .from(eventGuests)
        .where(isNotNull(eventGuests.email))
    ).map((g) => g.eventId),
  );
  const seen = new Set<string>();
  const repair = new Set<string>();
  const guestsToHide: EventRow[] = [];
  const strays: { googleCalendarId: string; googleId: string }[] = [];
  for (const calendar of made) {
    const googleCalendarId = calendar.googleCalendarId!;
    let found: GoogleEvent[];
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
          await remove(db, deps, calendarUrl(googleCalendarId, "/acl/default"));
        }
        result.repaired++;
      }
      found = await listGoogleEvents(db, deps, googleCalendarId, from);
    } catch (error) {
      // Everything waits for the account to be connected again.
      if (error instanceof GoogleConnectionBroken) return result;
      if (!isGone(error)) throw error;
      // Deleted in Google: it's made again, and its events written into it.
      await db
        .delete(googleEventCopies)
        .where(eq(googleEventCopies.googleCalendarId, googleCalendarId));
      if (calendar.id) {
        await db
          .update(calendars)
          .set({ googleCalendarId: null })
          .where(eq(calendars.id, calendar.id));
        await queueCalendarCreate(db, calendar.id, today);
      } else {
        await db
          .delete(chapterSettings)
          .where(eq(chapterSettings.name, PRIVATE_CALENDAR_ROW));
        await queuePrivateCalendarCreate(db, today);
      }
      result.queued++;
      continue;
    }
    for (const copy of found) {
      if (copy.status === "cancelled") continue;
      const hq = belongs.get(copy.id);
      if (!hq) {
        strays.push({ googleCalendarId, googleId: copy.id });
      } else if (hq.on !== googleCalendarId) {
        // HQ may have no record of a cancelled event's copy, so where it
        // was found is where it's removed from.
        if (hq.event.cancelledAt) {
          await recordCopy(db, hq.event.id, googleCalendarId);
        }
        repair.add(hq.event.id);
      } else {
        seen.add(copy.id);
        if (!matches(copy, googleBody(hq.event, timeZone))) {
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
  // Copies missing from their calendar, or left behind on another one.
  for (const [googleId, { event, on }] of belongs) {
    if (!seen.has(googleId) && (on || copied.has(event.id))) {
      repair.add(event.id);
    }
  }

  for (const eventId of repair) {
    try {
      await syncEvent(db, deps, atOnce, eventId);
      result.repaired++;
    } catch (error) {
      if (error instanceof GoogleConnectionBroken) return result;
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
