import { and, eq, isNull, lte, or, sql } from "drizzle-orm";
import {
  CALENDAR_KIND,
  placeInGoogle,
  type GooglePlace,
  PRIVATE_CALENDAR_KIND,
} from "../../calendars.ts";
import { getChapterSettings } from "../../chapter-settings.ts";
import { now } from "../../clock.ts";
import type { Database } from "../../db/index.ts";
import { events, googleCopyWrites, outbox } from "../../db/schema.ts";
import {
  deliverSoon,
  OutOfTime,
  stopIfOutOfTime,
  Waiting,
  type Step,
} from "../../jobs/outbox.ts";
import { GoogleConnectionBroken, GoogleRequestFailed } from "../client.ts";
import { getGoogleConnection } from "../tokens.ts";
import { type Deps, WAITED, googleEventId, toThrow } from "./google-api.ts";
import {
  type EventRow,
  type Written,
  answersIn,
  attendeesOf,
  copyOf,
  detailsHash,
  forgetNotes,
  googleBody,
  hasEnded,
  isThere,
  lastWrite,
  noteEnded,
  noteSending,
  readAnyCopy,
  recordCopy,
  rememberWrite,
  sentHash,
} from "./event-copies.ts";
import {
  isPublicInGoogle,
  leavePublic,
  makePrivate,
  noteIfHidden,
  refuseWhileSharingChanges,
  takeOff,
} from "./calendar-sharing.ts";
import {
  CopyAppeared,
  moveCopy,
  updateCopy,
  writeEvent,
} from "./copy-writes.ts";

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
  await forgetNotes(db, eventId, hidden);
  return kept;
}

type SyncOptions = {
  /** The guest whose answer someone just changed in HQ. */
  answeredGuestId?: string;
  /** Called by the row that's making the event's calendar. */
  makingCalendar?: boolean;
};

/** What HQ read isn't what Google has anymore. */
const isOutOfDate = (error: unknown) =>
  error instanceof CopyAppeared ||
  (error instanceof GoogleRequestFailed && error.status === 412);

// A change saved while Google answers starts the event over, this many times
// at most before the row is tried again later.
export const PASSES = 5;

/**
 * Brings one event's Google copy in line with HQ, in a step named with
 * `prefix`. A copy on another calendar is moved, so it keeps its identity and
 * its guests; a copy of an event that's cancelled, gone from HQ, or on no
 * calendar, is deleted. It starts from where the copy is each time, so a retry
 * after a failure half way never leaves a second one, and a public calendar
 * only ever gets the event as it is now.
 */
export async function syncEvent(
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
export async function syncEach(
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

  if (!event || !target || event.cancelledAt) {
    const noted = await db
      .select({ id: googleCopyWrites.googleCalendarId })
      .from(googleCopyWrites)
      .where(eq(googleCopyWrites.eventId, eventId));
    const on = new Set([
      ...(recorded ? [recorded] : []),
      ...noted.map((n) => n.id),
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
   * `calendar`, and whether that copy is still as HQ last sent it, so its guests
   * have nothing new to hear. A copy that only looks right doesn't count: someone
   * may have typed the same into Google and told nobody.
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
    const told =
      answeredGuestId === undefined &&
      copy !== null &&
      last?.sentHash === sentHash(details, attendees) &&
      last.returnedHash === detailsHash(copy);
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
