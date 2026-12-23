import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, lt, ne } from "drizzle-orm";
import { getChapterSettings } from "./chapter-settings.ts";
import { formatChapterTime } from "./chapter-time.ts";
import { eventsWithCalendar } from "./calendars.ts";
import { now } from "./clock.ts";
import type { CreditLabel } from "./closing.ts";
import type { Database } from "./db/index.ts";
import {
  calendarEditors,
  calendars,
  eventCredits,
  events,
  members,
} from "./db/schema.ts";
import {
  canSeeEvent,
  countsTowardProgress,
  getEvent,
  requirementsById,
  type EventDetail,
} from "./events.ts";
import { formatDuration } from "../lib/duration.ts";
import {
  FORMER_MEMBER,
  loadMemberNames,
  loadNamesOrFormer,
} from "./members/name.ts";
import { sendNotificationToMembers } from "./notifications/send.ts";
import { withNotificationsOn } from "./notifications/switch.ts";
import {
  canEditCalendar,
  editsACalendar,
  loadTermAccess,
  type Access,
} from "./permissions/check.ts";
import { holdersOf } from "./permissions/last-admin.ts";
import { termIncludingToday } from "./terms.ts";

// Suggested events: who approves them, what waits for them, and telling them.
// Approving and declining are in server/actions/event-suggestions.ts. A
// repeating event is suggested, decided and submitted again as one.

/** An email's subject can't be longer than the email handler accepts. */
export const SUBJECT_MAX = 200;

/** Everyone in the chapter who can edit the calendar today. */
async function whoCanEdit(
  db: Database,
  calendarId: string | null,
): Promise<string[]> {
  const editing = await holdersOf(db, "edit-all-calendars");
  const live = (
    await db
      .select({ id: members.id })
      .from(members)
      .where(isNull(members.removedAt))
  ).map((m) => m.id);
  const term = await termIncludingToday(db);
  if (term) {
    const accessIn = await loadTermAccess(db, [term.id], live);
    for (const id of live) {
      if (canEditCalendar(accessIn(term.id, id), calendarId)) editing.add(id);
    }
  } else if (calendarId) {
    // Between terms, only editors chosen by name are anyone.
    const named = await db
      .select({ memberId: calendarEditors.memberId })
      .from(calendarEditors)
      .where(eq(calendarEditors.calendarId, calendarId));
    for (const { memberId } of named) if (memberId) editing.add(memberId);
  }
  return live.filter((id) => editing.has(id));
}

/** Tells the calendar's editors that a suggestion waits for them. */
export async function tellEditors(
  tx: Database,
  event: { id: string; title: string; startsAt: Date; repeats: boolean },
  calendarId: string | null,
  suggesterId: string,
): Promise<void> {
  const editors = await withNotificationsOn(
    tx,
    (await whoCanEdit(tx, calendarId)).filter((id) => id !== suggesterId),
  );
  if (!editors.length) return;
  const { timeZone } = await getChapterSettings(tx);
  const suggester =
    (await loadMemberNames(tx, [suggesterId])).get(suggesterId)?.name ?? "";
  await sendNotificationToMembers(tx, editors, {
    // Each time it's submitted is news of its own.
    key: `event-suggested:${event.id}:${randomUUID()}`,
    category: "events",
    kind: "event-suggested",
    icon: "calendar-plus",
    text: [
      { text: suggester, bold: true },
      { text: " suggested " },
      { text: event.title, bold: true },
      {
        text: ` on ${formatChapterTime(event.startsAt, timeZone, "EEE, MMM d")}.`,
      },
    ],
    // By the time a repeating one is opened, this date may have passed.
    href: `/events/${event.id}${event.repeats ? "?suggestion=next" : ""}`,
    email: {
      subject: `${suggester} suggested an event: ${event.title}`.slice(
        0,
        SUBJECT_MAX,
      ),
    },
  });
}

/**
 * The date of a repeating suggestion to decide on in place of this one: null
 * unless this one waits and has passed, or when none this member can approve
 * is still to come.
 */
export async function nextWaitingDate(
  db: Database,
  access: Access,
  event: Pick<EventDetail, "seriesId" | "ends" | "suggestion">,
): Promise<string | null> {
  if (event.suggestion?.state !== "waiting") return null;
  if (!event.seriesId || event.ends > now()) return null;
  const later = await eventsWithCalendar(db)
    .where(
      and(
        eq(events.seriesId, event.seriesId),
        eq(events.suggestionState, "waiting"),
        gt(events.endsAt, now()),
      ),
    )
    .orderBy(asc(events.startsAt));
  return (
    later.find((d) => canEditCalendar(access, d.calendarId))?.eventId ?? null
  );
}

/**
 * Whether a repeating suggestion has waiting dates on calendars this member
 * can't edit, which stay waiting whatever they decide.
 */
export async function waitsForOthers(
  db: Database,
  access: Access,
  event: Pick<EventDetail, "seriesId">,
): Promise<boolean> {
  if (!event.seriesId) return false;
  const waiting = await eventsWithCalendar(db).where(
    and(
      eq(events.seriesId, event.seriesId),
      eq(events.suggestionState, "waiting"),
    ),
  );
  return waiting.some((d) => !canEditCalendar(access, d.calendarId));
}

/**
 * Who hears what was decided on a suggestion: whoever suggested it, unless
 * they're the one deciding or have left the chapter. A deleted account counts
 * as having left.
 */
export async function suggesterToTell(
  db: Database,
  suggestedById: string | null,
  decidingId: string,
): Promise<string | null> {
  if (!suggestedById || suggestedById === decidingId) return null;
  const [member] = await db
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.id, suggestedById), isNull(members.removedAt)));
  return member?.id ?? null;
}

/** A suggested event waiting for approval, for the closing queue. */
export type EventSuggestion = {
  id: string;
  title: string;
  startsAt: Date;
  allDay: boolean;
  suggestedAt: Date;
  suggestedBy: string;
  credit: CreditLabel[];
};

/**
 * The suggestions this member can approve, the oldest first. One whose date
 * has passed can't be approved, so it isn't here. A repeating one is a single
 * row, at its next date.
 */
export async function listSuggestions(
  db: Database,
  access: Access,
): Promise<EventSuggestion[]> {
  if (!editsACalendar(access)) return [];
  const waiting = await db
    .select({
      id: events.id,
      title: events.title,
      startsAt: events.startsAt,
      allDay: events.allDay,
      suggestedAt: events.createdAt,
      byId: events.suggestedByMemberId,
      seriesId: events.seriesId,
    })
    .from(events)
    .where(and(eq(events.suggestionState, "waiting"), gt(events.endsAt, now())))
    .orderBy(asc(events.createdAt), asc(events.startsAt), asc(events.id));
  if (!waiting.length) return [];
  const calendarOf = new Map(
    (
      await eventsWithCalendar(db).where(
        inArray(
          events.id,
          waiting.map((e) => e.id),
        ),
      )
    ).map((e) => [e.eventId, e.calendarId]),
  );
  const seen = new Set<string>();
  const theirs = waiting.filter((e) => {
    if (!canEditCalendar(access, calendarOf.get(e.id) ?? null)) return false;
    if (!e.seriesId) return true;
    if (seen.has(e.seriesId)) return false;
    seen.add(e.seriesId);
    return true;
  });
  if (!theirs.length) return [];
  const credits = await db
    .select({
      eventId: eventCredits.eventId,
      requirementId: eventCredits.requirementId,
      amount: eventCredits.amount,
    })
    .from(eventCredits)
    .where(
      and(
        inArray(
          eventCredits.eventId,
          theirs.map((e) => e.id),
        ),
        eq(eventCredits.kind, "attending"),
      ),
    )
    .orderBy(asc(eventCredits.position));
  const [requirementsOf, names] = await Promise.all([
    requirementsById(db, [...new Set(credits.map((c) => c.requirementId))]),
    suggesterNames(
      db,
      theirs.flatMap((e) => (e.byId ? [e.byId] : [])),
    ),
  ]);
  return theirs.map(({ byId, ...e }) => ({
    id: e.id,
    title: e.title,
    startsAt: e.startsAt,
    allDay: e.allDay,
    suggestedAt: e.suggestedAt,
    suggestedBy: names(byId),
    credit: credits.flatMap((c) => {
      const r = c.eventId === e.id && requirementsOf.get(c.requirementId);
      if (!r) return [];
      const amount =
        r.kind === "hours" ? formatDuration(c.amount) : String(c.amount);
      return [{ name: r.name, color: r.color, text: `${r.name} ${amount}` }];
    }),
  }));
}

/**
 * The chapter events on at the same time as this one that the member may
 * see, soonest first, each with its calendar's name.
 */
export async function eventsAtSameTime(
  db: Database,
  access: Access,
  event: Pick<EventDetail, "id" | "starts" | "ends">,
): Promise<
  {
    id: string;
    title: string;
    starts: Date;
    ends: Date;
    allDay: boolean;
    calendarName: string | null;
  }[]
> {
  const rows = await db
    .select({ id: events.id })
    .from(events)
    .where(
      and(
        ne(events.id, event.id),
        lt(events.startsAt, event.ends),
        gt(events.endsAt, event.starts),
        countsTowardProgress,
      ),
    )
    .orderBy(asc(events.startsAt), asc(events.id));
  const found = [];
  // One full load per event; few run at the same time.
  for (const { id } of rows) {
    const other = await getEvent(db, id);
    if (!other || !canSeeEvent(access, other)) continue;
    const [calendar] = other.calendarId
      ? await db
          .select({ name: calendars.name })
          .from(calendars)
          .where(eq(calendars.id, other.calendarId))
      : [];
    found.push({
      id,
      title: other.title,
      starts: other.starts,
      ends: other.ends,
      allDay: other.allDay,
      calendarName: calendar?.name ?? null,
    });
  }
  return found;
}

/**
 * Who suggested each event, by member id: "A former member" for someone HQ no
 * longer has or whose account was deleted.
 */
export async function suggesterNames(
  db: Database,
  memberIds: string[],
): Promise<(id: string | null) => string> {
  const names = await loadNamesOrFormer(db, memberIds);
  return (id) => {
    const name = id && names.get(id)?.name;
    return name && name !== FORMER_MEMBER ? name : "A former member";
  };
}
