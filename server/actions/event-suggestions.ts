import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import { scheduleAttendanceNotices } from "../attendance-notices.ts";
import { eventsWithCalendar, queueEventSync } from "../calendars.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { events, eventSeries } from "../db/schema.ts";
import { timeEventReminders } from "../event-reminders.ts";
import { timeGuestAnswerReads } from "../guest-answers.ts";
import { canSeeEvent, getEvent } from "../events.ts";
import { loadMemberNames } from "../members/name.ts";
import { followEventChats } from "../messages/event-chats.ts";
import type { TextPart } from "../notifications/model.ts";
import { sendNotification } from "../notifications/send.ts";
import { canEditCalendar, loadAccess } from "../permissions/check.ts";
import { SUBJECT_MAX, suggesterToTell } from "../suggestions.ts";
import {
  defineAction,
  Forbidden,
  InvalidInput,
  NotFound,
  type Actor,
} from "./define.ts";

// Approving and declining a suggested event, for those who can edit its
// calendar. A repeating one is decided whole: every date still to come.

const FEATURE = "events";

/**
 * Locks the series an event belongs to, if any, so two changes to it can't
 * each rewrite the dates.
 */
export async function lockSeries(tx: Database, eventId: string) {
  const [head] = await tx
    .select({ seriesId: events.seriesId })
    .from(events)
    .where(eq(events.id, eventId));
  if (!head?.seriesId) return;
  await tx
    .select({ id: eventSeries.id })
    .from(eventSeries)
    .where(eq(eventSeries.id, head.seriesId))
    .for("update");
}

/** Each date with the calendar it's on. */
export async function withCalendars<T extends { id: string }>(
  tx: Database,
  dates: T[],
): Promise<(T & { calendarId: string | null })[]> {
  if (!dates.length) return [];
  const calendarOf = new Map(
    (
      await eventsWithCalendar(tx).where(
        inArray(
          events.id,
          dates.map((d) => d.id),
        ),
      )
    ).map((r) => [r.eventId, r.calendarId]),
  );
  return dates.map((d) => ({
    ...d,
    calendarId: calendarOf.get(d.id) ?? null,
  }));
}

/** The event, locked, refusing anyone who can't edit its calendar. */
async function forDeciding(tx: Database, actor: Actor, eventId: string) {
  await lockSeries(tx, eventId);
  await tx
    .select({ id: events.id })
    .from(events)
    .where(eq(events.id, eventId))
    .for("update");
  const event = await getEvent(tx, eventId);
  if (!event) throw new NotFound("That event");
  const access = await loadAccess(tx, actor.memberId);
  if (!canSeeEvent(access, event)) throw new NotFound("That event");
  if (!canEditCalendar(access, event.calendarId)) throw new Forbidden();
  return { event, access };
}

type Deciding = Awaited<ReturnType<typeof forDeciding>>;

/**
 * Saves the decision on every waiting date, less any moved to a calendar this
 * member can't edit; the ids decided. A date that has passed can only be
 * declined.
 */
async function decide(
  tx: Database,
  actor: Actor,
  { event, access }: Deciding,
  values: { suggestionState: "declined" | null; reason: string | null },
): Promise<string[]> {
  const at = now();
  const waiting = await tx
    .select({ id: events.id })
    .from(events)
    .where(
      and(
        event.seriesId
          ? eq(events.seriesId, event.seriesId)
          : eq(events.id, event.id),
        eq(events.suggestionState, "waiting"),
        values.suggestionState === null ? gt(events.endsAt, at) : undefined,
      ),
    )
    .for("update");
  const ids = (await withCalendars(tx, waiting))
    .filter((d) => canEditCalendar(access, d.calendarId))
    .map((d) => d.id);
  await tx
    .update(events)
    .set({
      suggestionState: values.suggestionState,
      suggestionDecidedByMemberId: actor.memberId,
      suggestionDecidedAt: at,
      suggestionDeclineReason: values.reason,
      updatedAt: at,
    })
    .where(inArray(events.id, ids));
  return ids;
}

/** Tells whoever suggested the event, if there is anyone to tell. */
async function tellSuggester(
  tx: Database,
  actor: Actor,
  { event }: Deciding,
  answer: {
    kind: "suggestion-approved" | "suggestion-declined";
    icon: "calendar-check" | "calendar-x";
    after: string;
    subject: string;
  },
) {
  const memberId = await suggesterToTell(
    tx,
    event.suggestion?.byId ?? null,
    actor.memberId,
  );
  if (!memberId) return;
  const by =
    (await loadMemberNames(tx, [actor.memberId])).get(actor.memberId)?.name ??
    "";
  const text: TextPart[] = [
    { text: event.title, bold: true },
    { text: ` was ${answer.subject} by ${by}${answer.after}` },
  ];
  await sendNotification(tx, {
    // It can be declined, submitted again and declined again.
    key: `${answer.kind}:${event.id}:${randomUUID()}`,
    memberId,
    category: "events",
    kind: answer.kind,
    icon: answer.icon,
    text,
    href: `/events/${event.id}`,
    email: {
      subject: `${event.title.slice(0, SUBJECT_MAX - 20)} was ${answer.subject}`,
    },
  });
}

const audited = (summary: string) =>
  function audit(
    _input: unknown,
    event: { id: string; title: string; decided: boolean },
  ) {
    return event.decided
      ? {
          summary,
          recordType: "event",
          recordId: event.id,
          recordName: event.title,
        }
      : null;
  };

/**
 * Puts a suggested event on its calendar, like any event from then on.
 * `dates` is how many went on.
 */
export const approveSuggestion = defineAction({
  name: "events.approve-suggestion",
  input: z.object({ eventId: z.uuid() }),
  // Edit access to its calendar, checked in `run`.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const deciding = await forDeciding(tx, actor, input.eventId);
    const { event } = deciding;
    const done = { id: event.id, title: event.title };
    // Approved already, or never a suggestion.
    if (!event.suggestion) return { ...done, decided: false, dates: 0 };
    if (event.suggestion.state === "declined") {
      throw new InvalidInput("", "This event was declined.");
    }
    if (event.ends <= now()) {
      throw new InvalidInput("", "This event's date has passed.");
    }
    const ids = await decide(tx, actor, deciding, {
      suggestionState: null,
      reason: null,
    });
    for (const id of ids) await queueEventSync(tx, id);
    await timeEventReminders(tx, ids);
    await timeGuestAnswerReads(tx, ids);
    await scheduleAttendanceNotices(tx, ids);
    // Its organiser and chairs, in the chat it was suggested with.
    await followEventChats(
      tx,
      ids.map((eventId) => ({ eventId, signedUp: [] })),
    );
    await tellSuggester(tx, actor, deciding, {
      kind: "suggestion-approved",
      icon: "calendar-check",
      after: ". It's on the calendar.",
      subject: "approved",
    });
    return { ...done, decided: true, dates: ids.length };
  },
  audit: audited("Approved a suggested event"),
});

/**
 * Keeps a suggested event off the calendar. It stays its suggester's, who
 * can change it and submit it again.
 */
export const declineSuggestion = defineAction({
  name: "events.decline-suggestion",
  input: z.object({
    eventId: z.uuid(),
    reason: z.string().trim().max(1000).optional(),
  }),
  // Edit access to its calendar, checked in `run`.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const deciding = await forDeciding(tx, actor, input.eventId);
    const { event } = deciding;
    const done = { id: event.id, title: event.title };
    if (!event.suggestion) {
      throw new InvalidInput("", "This event is already on the calendar.");
    }
    if (event.suggestion.state === "declined") {
      return { ...done, decided: false };
    }
    const reason = input.reason || null;
    await decide(tx, actor, deciding, { suggestionState: "declined", reason });
    await tellSuggester(tx, actor, deciding, {
      kind: "suggestion-declined",
      icon: "calendar-x",
      after: reason ? `: "${reason}"` : ".",
      subject: "declined",
    });
    return { ...done, decided: true };
  },
  audit: audited("Declined a suggested event"),
});
