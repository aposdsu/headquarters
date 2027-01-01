import { and, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  CALENDAR_DELETE_KIND,
  CALENDAR_KIND,
  CALENDAR_NAME_KIND,
  CALENDAR_SHARING_KIND,
  EVENT_KIND,
  GUEST_KIND,
  googleCalendarsOn,
  isForEveryone,
  placeInGoogle,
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
import { deliverSoon, queueSideEffect, type Handlers } from "../jobs/outbox.ts";
import { GoogleConnectionBroken, GoogleNeedsPermission } from "./client.ts";
import { sameAddress } from "./accounts.ts";
import {
  Anything,
  CHECK_FROM_MS,
  CalendarAnswer,
  type Deps,
  GUEST_LISTS_A_DAY,
  GUEST_LISTS_KIND,
  atOnce,
  calendarUrl,
  connectedAddress,
  eventUrl,
  googleEventId,
  isGone,
  remove,
  request,
  wasDeleted,
} from "./calendar-sync/google-api.ts";
import {
  type EventRow,
  GoogleEvent,
  copyOf,
  detailsHash,
  forgetCalendar,
  forgetMissing,
  googleBody,
  listGoogleEvents,
  matches,
  notSending,
  noteCopy,
  sentHash,
} from "./calendar-sync/event-copies.ts";
import {
  type Address,
  MISSING_DAYS,
  noteMissing,
  provesGone,
  tellCalendarManagers,
  todayInUtc,
} from "./calendar-sync/missing-calendars.ts";
import {
  isPublicInGoogle,
  makePrivate,
} from "./calendar-sync/calendar-sharing.ts";
import { syncEvent } from "./calendar-sync/sync.ts";
import {
  createCalendar,
  createPrivateCalendar,
  deleteCalendar,
  matchSharing,
  renameCalendar,
  shareCalendar,
} from "./calendar-sync/calendars.ts";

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
  const app = appName(settings);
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
          text: ` was gone from Google, so ${app} made it again. Anyone who had added it to their own calendar has the old one, which won't change anymore. Ask them to add it again.`,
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
  const connected = connectedAddress(deps);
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
          text: `${app} can't find ${which} in Google, so changes to ${some ? "their events" : "events"} don't show there. Ask the system admin to check that ${app} uses the right calendar account.`,
        },
      ],
      subject: `${app} can't find ${some ? which : "its calendars"} in Google`,
      href: "/settings/chapter/calendars",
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
