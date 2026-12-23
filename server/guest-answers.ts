import {
  and,
  asc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import { recordAudit } from "./audit-record.ts";
import { GUEST_KIND, googleCalendarsOn } from "./calendars.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  eventGuests,
  events,
  googleEventCopies,
  outbox,
  scheduledJob,
} from "./db/schema.ts";
import type { GuestAnswer } from "./events.ts";
import { isOnForAnyone } from "./features/check.ts";
import { answersOnGoogle, googleEventId } from "./google/calendar-sync.ts";
import {
  GoogleBadResponse,
  GoogleConnectionBroken,
  GoogleNeedsPermission,
  GoogleRequestFailed,
  type GoogleDeps,
} from "./google/client.ts";
import type { DailyTask } from "./jobs/handlers.ts";
import { deliverSoon, queuedWorkIn, type Handlers } from "./jobs/outbox.ts";
import { getQStash } from "./jobs/qstash.ts";
import { timeJob } from "./jobs/schedule.ts";
import { fillSpot, lockEvent } from "./waitlist.ts";

// Guests answer their invitation in Google. HQ reads the answers when someone
// opens the event, just before its sign-ups lock, before it's closed, and
// each morning for the next two weeks' events. It never listens for changes,
// which would wake the database whenever a guest answers.

export const REFRESH_ACTION = "events.refresh-guest-answers";
const GUEST_ANSWERS_KIND = "guest-answers";
const DAY_MS = 24 * 60 * 60 * 1000;
const DAYS_AHEAD = 14;

/** While someone waits for the page: one short try, and the last answers if it fails. */
export const PAGE_WAIT: GoogleDeps = { timeoutMs: 3_000, retries: 0 };

/** HQ's word for an answer in Google. */
const ANSWER: Record<string, GuestAnswer | undefined> = {
  needsAction: "needs-action",
  accepted: "yes",
  declined: "no",
  tentative: "maybe",
};

const hasInvitedGuest = (db: Database) =>
  exists(
    db
      .select({ id: eventGuests.id })
      .from(eventGuests)
      .where(
        and(eq(eventGuests.eventId, events.id), isNotNull(eventGuests.email)),
      ),
  );

/** What Google said, and when HQ asked. */
export type AnswersRead = { answers: Map<string, string>; at: Date };

/**
 * The guests' answers on the event's Google copy, or null when there's
 * nothing to read: no guest was invited by email, Google has no copy, or the
 * event is cancelled or closed. Call it outside a transaction, so a slow
 * answer never holds one open.
 */
export async function askGoogle(
  db: Database,
  eventId: string,
  deps: GoogleDeps = {},
): Promise<AnswersRead | null> {
  if (!(await googleCalendarsOn(db))) return null;
  const [copy] = await db
    .select({ googleCalendarId: googleEventCopies.googleCalendarId })
    .from(events)
    .innerJoin(googleEventCopies, eq(googleEventCopies.eventId, events.id))
    .where(
      and(
        eq(events.id, eventId),
        isNull(events.cancelledAt),
        isNull(events.closedAt),
        hasInvitedGuest(db),
      ),
    );
  if (!copy) return null;
  const at = now();
  const answers = await answersOnGoogle(
    db,
    deps,
    copy.googleCalendarId,
    googleEventId(eventId),
  );
  return { answers, at };
}

/**
 * Saves the answers read from Google. A guest who now says No gives their
 * spot to the next member waiting. Says whether any changed, with the event's
 * title for the audit entry.
 */
export async function saveAnswers(
  tx: Database,
  eventId: string,
  { answers, at }: AnswersRead,
): Promise<{ id: string; title: string; changed: boolean }> {
  await lockEvent(tx, eventId);
  const [event] = await tx.select().from(events).where(eq(events.id, eventId));
  const result = { id: eventId, title: event?.title ?? "", changed: false };
  // Deleted, cancelled or closed since, or a later read was saved first.
  if (
    !event ||
    event.cancelledAt ||
    event.closedAt ||
    (event.guestAnswersReadAt && event.guestAnswersReadAt > at)
  ) {
    return result;
  }

  // An answer changed in HQ stands until Google has it: what Google said
  // before then is the old one.
  const sent = await tx
    .select({ guestId: sql<string | null>`${outbox.payload}->>'guestId'` })
    .from(outbox)
    .where(
      and(
        eq(outbox.kind, GUEST_KIND),
        sql`${outbox.payload}->>'eventId' = ${eventId}`,
        or(isNull(outbox.doneAt), gt(outbox.doneAt, at)),
      ),
    );
  const changedInHq = new Set(sent.map((r) => r.guestId));

  const guests = await tx
    .select()
    .from(eventGuests)
    .where(and(eq(eventGuests.eventId, eventId), isNotNull(eventGuests.email)));
  let freed = false;
  for (const guest of guests) {
    const answer = ANSWER[answers.get(guest.email!.toLowerCase()) ?? ""];
    if (!answer || changedInHq.has(guest.id)) continue;
    await tx
      .update(eventGuests)
      .set({ answer, answerReadAt: at })
      .where(eq(eventGuests.id, guest.id));
    if (answer === guest.answer) continue;
    result.changed = true;
    freed ||= answer === "no";
  }
  await tx
    .update(events)
    .set({ guestAnswersReadAt: at })
    .where(eq(events.id, eventId));
  if (freed) await fillSpot(tx, eventId);
  return result;
}

/** The audit entry for a read that changed an answer. */
export function answersAudit(event: { id: string; title: string }) {
  return {
    summary: "Read guests' answers from Google",
    recordType: "event",
    recordId: event.id,
    recordName: event.title,
  };
}

/**
 * Reads the event's guests' answers from Google and saves them, as HQ itself.
 * Throws when Google fails, leaving the last ones as they were.
 */
export async function readGuestAnswers(
  db: Database,
  eventId: string,
  deps: GoogleDeps = {},
): Promise<void> {
  const read = await askGoogle(db, eventId, deps);
  if (!read) return;
  const queued = await db.transaction(async (tx) => {
    const saved = await saveAnswers(tx, eventId, read);
    if (saved.changed) {
      await recordAudit(tx, "hq", {
        action: REFRESH_ACTION,
        ...answersAudit(saved),
      });
    }
    return queuedWorkIn(tx);
  });
  if (queued) await deliverSoon();
}

const lockJobKey = (eventId: string) => `${GUEST_ANSWERS_KIND}:${eventId}:lock`;

/**
 * Makes, moves or removes each event's read before its sign-ups lock. Call it
 * inside the action that saves the events.
 */
export async function timeGuestAnswerReads(
  tx: Database,
  eventIds: string[],
): Promise<void> {
  if (eventIds.length === 0 || !(await isOnForAnyone(tx, "guests"))) return;
  const keys = eventIds.map(lockJobKey);
  // A read that already ran makes way for one before the new lock time.
  await tx
    .delete(scheduledJob)
    .where(
      and(inArray(scheduledJob.key, keys), isNotNull(scheduledJob.queuedAt)),
    );
  await tx.delete(outbox).where(
    inArray(
      outbox.key,
      keys.map((key) => `job:${key}`),
    ),
  );
  const rows = await tx
    .select({ id: events.id, locksAt: events.signUpsLockAt })
    .from(events)
    .where(inArray(events.id, eventIds));
  for (const { id, locksAt } of rows) {
    await timeJob(tx, getQStash(), {
      key: lockJobKey(id),
      kind: GUEST_ANSWERS_KIND,
      payload: { eventId: id },
      timing: "reminder",
      // A moment early, so a lock that falls on a slot is read for in the
      // slot before it, while a spot a guest gave up can still be filled.
      due: locksAt && new Date(locksAt.getTime() - 1),
    });
  }
}

/** The handler for the read before sign-ups lock. */
export function guestAnswersHandlers(deps: GoogleDeps = {}): Handlers {
  return {
    [GUEST_ANSWERS_KIND]: async ({ payload, db }) => {
      const { eventId } = z.object({ eventId: z.uuid() }).parse(payload);
      if (!(await isOnForAnyone(db, "guests"))) return;
      await readGuestAnswers(db, eventId, deps);
    },
  };
}

/** The daily read, for the events under way or in the next two weeks. */
export function readUpcomingGuestAnswers(deps: GoogleDeps = {}): DailyTask {
  return async ({ db }) => {
    if (!(await isOnForAnyone(db, "guests"))) return;
    const at = now();
    const upcoming = await db
      .select({ id: events.id })
      .from(events)
      .where(
        and(
          gt(events.endsAt, at),
          lte(events.startsAt, new Date(at.getTime() + DAYS_AHEAD * DAY_MS)),
          isNull(events.cancelledAt),
          hasInvitedGuest(db),
        ),
      )
      .orderBy(asc(events.startsAt));
    const refused: unknown[] = [];
    for (const { id } of upcoming) {
      try {
        await readGuestAnswers(db, id, deps);
      } catch (error) {
        // Nothing can be read until an admin connects the account again.
        if (
          error instanceof GoogleConnectionBroken ||
          error instanceof GoogleNeedsPermission
        ) {
          return;
        }
        // Google refusing one event says nothing about the next. Anything
        // else would fail for them all, each after its own retries.
        if (
          !(error instanceof GoogleRequestFailed) &&
          !(error instanceof GoogleBadResponse)
        ) {
          throw error;
        }
        refused.push(error);
      }
    }
    if (refused.length) throw refused[0];
  };
}
