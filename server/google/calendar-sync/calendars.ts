import { and, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  eventCalendar,
  NOT_OPENING,
  isForEveryone,
  mayBeOnGoogle,
  placeInGoogle,
  PRIVATE_CALENDAR_BY_ROW,
  PRIVATE_CALENDAR_ROW,
  privateCalendarId,
} from "../../calendars.ts";
import { appName, getChapterSettings } from "../../chapter-settings.ts";
import { now } from "../../clock.ts";
import type { Database } from "../../db/index.ts";
import {
  calendars,
  chapterSettings,
  events,
  googleCopyWrites,
} from "../../db/schema.ts";
import { deliverSoon, UntilSweep, type Handler } from "../../jobs/outbox.ts";
import { GoogleConnectionBroken } from "../client.ts";
import {
  API,
  Anything,
  CHECK_FROM_MS,
  type Deps,
  Made,
  atOnce,
  calendarUrl,
  connectedAddress,
  hqEventId,
  isGone,
  remove,
  request,
  wasDeleted,
} from "./google-api.ts";
import {
  attendeesOf,
  detailsHash,
  forgetCalendar,
  googleBody,
  lastWrite,
  listGoogleEvents,
  matches,
  noteCopy,
  sentHash,
} from "./event-copies.ts";
import {
  MISSING_DAYS,
  noteMissing,
  seesOneBy,
  tellCalendarManagers,
} from "./missing-calendars.ts";
import { PUBLIC_RULE, makeLimited, makePrivate } from "./calendar-sharing.ts";
import { PASSES, syncEach, syncEvent } from "./sync.ts";

const CalendarPayload = z.object({ calendarId: z.uuid() });

async function readCalendar(db: Database, id: string) {
  const [calendar] = await db
    .select()
    .from(calendars)
    .where(eq(calendars.id, id));
  return calendar;
}

/**
 * Makes the Google calendar public or private to match who can see it in HQ,
 * and looks again once Google has answered: a change saved in between may have
 * been carried out first. Events that can't be on a public calendar leave
 * before it becomes one.
 */
export async function matchSharing(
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
    // The account needs new access, which says nothing about this calendar.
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
export function createCalendar(deps: Deps): Handler {
  return async ({ payload, step, db }) => {
    const { calendarId } = CalendarPayload.parse(payload);
    const calendar = await readCalendar(db, calendarId);
    if (!calendar) return; // deleted in HQ before it was made
    if (calendar.subscribedGoogleId) return; // someone else's
    if (!calendar.googleCalendarId) {
      const { timeZone } = await getChapterSettings(db);
      await step("create", async () => {
        const madeBy = connectedAddress(deps);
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
export function createPrivateCalendar(deps: Deps): Handler {
  return async ({ step, db }) => {
    if (!(await privateCalendarId(db))) {
      const settings = await getChapterSettings(db);
      await step("create", async () => {
        const madeBy = connectedAddress(deps);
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
export function renameCalendar(deps: Deps): Handler {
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
export function shareCalendar(deps: Deps): Handler {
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
export function deleteCalendar(deps: Deps): Handler {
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
        const app = appName(await getChapterSettings(db));
        await tellCalendarManagers(db, deps, {
          key: `deleted:${googleCalendarId}`,
          text: [
            { text: `${app} couldn't delete ` },
            name ? { text: name, bold: true } : { text: "a calendar" },
            {
              text: ` from Google, because it can't find that calendar there. People may still see it and its events. ${app} deletes it if it turns up again. Until then, ask an admin to look for ${name ?? "it"} in Google Calendar, and to delete it there if they find it.`,
            },
          ],
          subject: `${app} couldn't delete ${name ?? "a calendar"} from Google`,
          href: "/settings/chapter/calendars",
        });
        throw new UntilSweep("Google can't find the calendar to delete.");
      }
    });
    await forgetCalendar(db, googleCalendarId);
  };
}

// Events.
