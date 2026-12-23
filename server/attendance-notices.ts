import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { now } from "./clock.ts";
import { canCloseEvent } from "./closing.ts";
import type { Database } from "./db/index.ts";
import {
  eventAttendance,
  eventAttendanceDecisions,
  eventChairs,
  eventCheckIns,
  events,
  eventSignUps,
} from "./db/schema.ts";
import { notSuggested } from "./events.ts";
import { isOn } from "./features/check.ts";
import { deliverSoon, queuedWorkIn, type Handlers } from "./jobs/outbox.ts";
import { getQStash } from "./jobs/qstash.ts";
import { scheduleJob } from "./jobs/schedule.ts";
import { slotFor } from "./jobs/slots.ts";
import { sendNotificationToMembers } from "./notifications/send.ts";
import { loadAccess } from "./permissions/check.ts";

// The "New task" notice for "Submit attendance": HQ adds that task by itself
// when an event ends, so nothing else would tell the member.

export const ATTENDANCE_NOTICE_KIND = "attendance-task-notice";

/** An email's subject can't be longer than the email handler accepts. */
const SUBJECT_MAX = 200;

/**
 * Schedules the notice for when each event ends, or at once for one that
 * already has. Call it inside the change that sets an event's end or adds
 * someone to its list. Asking twice for the same time schedules it once, and
 * a job left at an old time finds nothing to do or schedules the new one. A
 * suggested event gets its job when it's approved.
 */
export async function scheduleAttendanceNotices(
  tx: Database,
  eventIds: readonly string[],
  /** Null leaves them to be handed over later. */
  qstash = getQStash(),
): Promise<void> {
  if (eventIds.length === 0) return;
  const rows = await tx
    .select({ id: events.id, endsAt: events.endsAt })
    .from(events)
    .where(and(inArray(events.id, [...eventIds]), notSuggested));
  for (const event of rows) {
    const due = event.endsAt > now() ? event.endsAt : now();
    await scheduleJob(tx, qstash, {
      key: `${ATTENDANCE_NOTICE_KIND}:${event.id}:${slotFor("deadline", due).getTime()}`,
      kind: ATTENDANCE_NOTICE_KIND,
      payload: { eventId: event.id },
      timing: "deadline",
      due,
    });
  }
}

const Payload = z.object({ eventId: z.uuid() });

/**
 * Tells the members on an ended event's list who didn't check in, haven't
 * sent attendance, haven't been decided on and can't close it, once each.
 */
async function sendAttendanceNotices(
  tx: Database,
  eventId: string,
): Promise<void> {
  const [event] = await tx.select().from(events).where(eq(events.id, eventId));
  if (!event || event.cancelledAt || event.closedAt) return;
  // Moved later since this was scheduled.
  if (event.endsAt > now()) {
    return scheduleAttendanceNotices(tx, [eventId]);
  }
  const rows = await tx
    .select({ memberId: eventSignUps.memberId })
    .from(eventSignUps)
    .leftJoin(
      eventCheckIns,
      and(
        eq(eventCheckIns.eventId, eventSignUps.eventId),
        eq(eventCheckIns.memberId, eventSignUps.memberId),
      ),
    )
    .leftJoin(
      eventAttendance,
      and(
        eq(eventAttendance.eventId, eventSignUps.eventId),
        eq(eventAttendance.memberId, eventSignUps.memberId),
      ),
    )
    .leftJoin(
      eventAttendanceDecisions,
      and(
        eq(eventAttendanceDecisions.eventId, eventSignUps.eventId),
        eq(eventAttendanceDecisions.memberId, eventSignUps.memberId),
      ),
    )
    .where(
      and(
        eq(eventSignUps.eventId, eventId),
        isNull(eventSignUps.cancelledAt),
        isNull(eventCheckIns.memberId),
        isNull(eventAttendance.memberId),
        isNull(eventAttendanceDecisions.memberId),
      ),
    );
  const chairIds = (
    await tx
      .select({ memberId: eventChairs.memberId })
      .from(eventChairs)
      .where(eq(eventChairs.eventId, eventId))
  ).map((c) => c.memberId);
  const told: string[] = [];
  for (const { memberId } of rows) {
    const access = await loadAccess(tx, memberId);
    if (
      !canCloseEvent(access, {
        organiserId: event.organiserMemberId,
        chairIds,
      }) &&
      (await isOn(tx, "tasks", access)) &&
      (await isOn(tx, "events", access))
    ) {
      told.push(memberId);
    }
  }
  const title = `Submit attendance for ${event.title}`;
  await sendNotificationToMembers(tx, told, {
    key: `task-added:attendance:${eventId}`,
    category: "tasks",
    kind: "task-added",
    icon: "list-checks",
    text: [{ text: "New task: " }, { text: title, bold: true }, { text: "." }],
    href: `/events/${eventId}`,
    email: { subject: `New task: ${title}`.slice(0, SUBJECT_MAX) },
  });
}

export function attendanceNoticeHandlers(): Handlers {
  return {
    [ATTENDANCE_NOTICE_KIND]: async ({ payload, db }) => {
      const { eventId } = Payload.parse(payload);
      const queued = await db.transaction(async (tx) => {
        await sendAttendanceNotices(tx, eventId);
        return queuedWorkIn(tx);
      });
      if (queued) await deliverSoon();
    },
  };
}
