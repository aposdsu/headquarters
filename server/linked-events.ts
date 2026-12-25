import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { amountWords } from "../lib/closing-words.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { formatChapterTime } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import {
  eventAttendanceDecisions,
  eventChairs,
  eventCredits,
  events,
  requirements,
} from "./db/schema.ts";
import { eventsWithCalendar } from "./calendars.ts";
import {
  canEditEvent,
  canSeeEvent,
  countsTowardProgress,
  getEvent,
} from "./events.ts";
import type { Access } from "./permissions/check.ts";
import type { Kind } from "./requirements.ts";
import { mapIn } from "./in-turn.ts";

// Reads for linked events: the parts of an event's set, for the event form
// and the event page, and the events the form's picker offers.

export type LinkedPart = {
  id: string;
  title: string;
  /** "Sat, Apr 3". */
  date: string;
  /** When it starts, in milliseconds, for keeping the parts in date order. */
  at: number;
  /** Closed with the member attending it, or excused, which counts. */
  attended: boolean;
};

export type LinkedSet = {
  linkId: string;
  /** The parts the member may see. */
  parts: LinkedPart[];
  /** Every part, seen or not: a member needs them all for the credit. */
  total: number;
  /** Which part the event is, counting from 1 in date order. */
  position: number;
  /** The member can edit every part, which changing the set needs. */
  changeable: boolean;
};

/**
 * The set the event is a part of, its parts in date order, leaving out the
 * cancelled ones, which no longer count. Null when it isn't linked, or is
 * cancelled and so no longer a part. A part the member may not see is left
 * out of the list but still counted, since its title and date aren't theirs
 * to know. Each part says whether the member attended it.
 */
export async function getLinkedSet(
  db: Database,
  eventId: string,
  access: Access,
): Promise<LinkedSet | null> {
  const memberId = access.memberId;
  const [event] = await db
    .select({ linkId: events.linkId })
    .from(events)
    .where(eq(events.id, eventId));
  if (!event?.linkId) return null;
  const parts = await db
    .select({
      id: events.id,
      title: events.title,
      startsAt: events.startsAt,
      closedAt: events.closedAt,
    })
    .from(events)
    .where(and(eq(events.linkId, event.linkId), isNull(events.cancelledAt)))
    .orderBy(asc(events.startsAt), asc(events.title));
  // ponytail: one full load per part; sets are a handful of events.
  const loaded = new Map(
    await mapIn(
      db,
      parts,
      async (p) => [p.id, await getEvent(db, p.id)] as const,
    ),
  );
  const attended = new Set(
    parts.length
      ? (
          await db
            .select({ eventId: eventAttendanceDecisions.eventId })
            .from(eventAttendanceDecisions)
            .where(
              and(
                eq(eventAttendanceDecisions.memberId, memberId),
                inArray(
                  eventAttendanceDecisions.eventId,
                  parts.filter((p) => p.closedAt).map((p) => p.id),
                ),
                ne(eventAttendanceDecisions.decision, "rejected"),
              ),
            )
        ).map((d) => d.eventId)
      : [],
  );
  const position = parts.findIndex((p) => p.id === eventId) + 1;
  if (!position) return null;
  const { timeZone } = await getChapterSettings(db);
  return {
    linkId: event.linkId,
    parts: parts.flatMap((p) => {
      const detail = loaded.get(p.id);
      if (!detail || !canSeeEvent(access, detail)) return [];
      return {
        id: p.id,
        title: p.title,
        date: formatChapterTime(p.startsAt, timeZone, "EEE, MMM d"),
        at: p.startsAt.getTime(),
        attended: attended.has(p.id),
      };
    }),
    total: parts.length,
    position,
    changeable: parts.every((p) => {
      const detail = loaded.get(p.id);
      return !!detail && canEditEvent(access, detail);
    }),
  };
}

export type LinkChoice = {
  id: string;
  title: string;
  /** "Sat, Apr 3", for its row once it's a part. */
  date: string;
  /** "Sat, Apr 3 · Service 3h", under its title in the picker. */
  detail: string;
  at: number;
};

/**
 * The events the member could link to this one: ones they can edit that
 * aren't cancelled, closed or in another set, newest first, each with its
 * date and main credit ("Sat, Apr 3 · Service 3h").
 */
export async function linkChoices(
  db: Database,
  access: Access,
  eventId: string,
): Promise<LinkChoice[]> {
  const open = await db
    .select({
      id: events.id,
      title: events.title,
      startsAt: events.startsAt,
      organiserId: events.organiserMemberId,
    })
    .from(events)
    .where(
      and(
        ne(events.id, eventId),
        countsTowardProgress,
        isNull(events.closedAt),
        isNull(events.linkId),
      ),
    )
    .orderBy(desc(events.startsAt));
  const ids = open.map((r) => r.id);
  const calendarOf = new Map(
    ids.length
      ? (await eventsWithCalendar(db).where(inArray(events.id, ids))).map(
          (r) => [r.eventId, r.calendarId],
        )
      : [],
  );
  const chairs = ids.length
    ? await db
        .select({
          eventId: eventChairs.eventId,
          memberId: eventChairs.memberId,
        })
        .from(eventChairs)
        .where(inArray(eventChairs.eventId, ids))
    : [];
  // The same check linking makes, so every choice offered can be linked.
  const rows = open.filter((r) =>
    canEditEvent(access, {
      calendarId: calendarOf.get(r.id) ?? null,
      organiserId: r.organiserId,
      suggestion: null,
      chairIds: chairs.filter((c) => c.eventId === r.id).map((c) => c.memberId),
    }),
  );
  const main = rows.length
    ? await db
        .select({
          eventId: eventCredits.eventId,
          amount: eventCredits.amount,
          name: requirements.name,
          kind: requirements.kind,
        })
        .from(eventCredits)
        .innerJoin(
          requirements,
          eq(requirements.id, eventCredits.requirementId),
        )
        .where(
          and(
            inArray(
              eventCredits.eventId,
              rows.map((r) => r.id),
            ),
            eq(eventCredits.kind, "attending"),
            eq(eventCredits.position, 0),
          ),
        )
    : [];
  const credit = new Map(
    main.map((m) => [
      m.eventId,
      `${m.name} ${amountWords(m.kind as Kind, m.amount)}`,
    ]),
  );
  const { timeZone } = await getChapterSettings(db);
  return rows.map((r) => {
    const date = formatChapterTime(r.startsAt, timeZone, "EEE, MMM d");
    return {
      id: r.id,
      title: r.title,
      date,
      detail: [date, credit.get(r.id)].filter(Boolean).join(" · "),
      at: r.startsAt.getTime(),
    };
  });
}
