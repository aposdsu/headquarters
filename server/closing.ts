import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { formatDuration } from "../lib/duration.ts";
import type { RequirementColor } from "../lib/requirement-colors.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  eventAttendance,
  eventAttendanceDecisions,
  eventChairs,
  eventCredits,
  eventSignUps,
  events,
} from "./db/schema.ts";
import { requirementsById } from "./events.ts";
import { loadMemberNames } from "./members/name.ts";
import { can, type Access } from "./permissions/check.ts";

// Who can close an event, and who can approve a close when the chapter asks
// for a second approval. Everything about closing asks these two.

/** The organiser, the event's chairs and anyone who can close events. */
export function canCloseEvent(
  access: Access,
  event: { organiserId: string | null; chairIds: string[] },
): boolean {
  return (
    event.organiserId === access.memberId ||
    event.chairIds.includes(access.memberId) ||
    can(access, "close-events")
  );
}

/**
 * The organiser and anyone who can close events, but never whoever closed it,
 * so a second person always looks. A chair can close an event but not
 * approve the close.
 */
export function canApproveClose(
  access: Access,
  event: { organiserId: string | null; closedById: string | null },
): boolean {
  if (event.closedById === access.memberId) return false;
  return event.organiserId === access.memberId || can(access, "close-events");
}

/** A requirement and amount an event gives, as its label shows it. */
export type CreditLabel = {
  name: string;
  color: RequirementColor;
  text: string;
};

/** An ended event nobody has closed, for the closing queue. */
export type EventToClose = {
  id: string;
  title: string;
  endsAt: Date;
  /** The member organises or chairs it, so it's on their Mine tab. */
  mine: boolean;
  /** Signed up and still on the list. */
  onList: number;
  sentAttendance: number;
  credit: CreditLabel[];
};

/** A closed event waiting for the second approval. */
export type EventToApprove = {
  id: string;
  title: string;
  closedAt: Date;
  closedBy: string;
  approved: number;
  rejected: number;
  credit: CreditLabel[];
};

/**
 * The closing queue for one member: ended events that aren't closed or
 * cancelled and that they can close, the one that ended longest ago first;
 * then closed events waiting for a second approval that they can approve,
 * the oldest close first.
 */
export async function listEventsToClose(
  db: Database,
  access: Access,
): Promise<{ toClose: EventToClose[]; toApprove: EventToApprove[] }> {
  const me = access.memberId;
  const count = (table: typeof eventSignUps | typeof eventAttendance) =>
    sql<number>`(select count(*)::int from ${table} where ${table.eventId} = ${events.id}${
      table === eventSignUps
        ? sql` and ${eventSignUps.cancelledAt} is null`
        : sql``
    })`;
  const decided = (decision: string) =>
    sql<number>`(select count(*)::int from ${eventAttendanceDecisions} where ${eventAttendanceDecisions.eventId} = ${events.id} and ${eventAttendanceDecisions.decision} = ${decision})`;

  // Someone who can close any event sees them all; anyone else only the ones
  // they organise or chair, which canCloseEvent then confirms.
  const ended = await db
    .select({
      id: events.id,
      title: events.title,
      endsAt: events.endsAt,
      organiserId: events.organiserMemberId,
      onList: count(eventSignUps),
      sentAttendance: count(eventAttendance),
    })
    .from(events)
    .where(
      and(
        isNull(events.closedAt),
        isNull(events.cancelledAt),
        lt(events.endsAt, now()),
        can(access, "close-events")
          ? undefined
          : or(
              eq(events.organiserMemberId, me),
              inArray(
                events.id,
                db
                  .select({ id: eventChairs.eventId })
                  .from(eventChairs)
                  .where(eq(eventChairs.memberId, me)),
              ),
            ),
      ),
    )
    .orderBy(asc(events.endsAt));
  const closed = await db
    .select({
      id: events.id,
      title: events.title,
      closedAt: events.closedAt,
      closedById: events.closedByMemberId,
      organiserId: events.organiserMemberId,
      approved: decided("approved"),
      rejected: decided("rejected"),
    })
    .from(events)
    .where(
      and(
        isNotNull(events.closedAt),
        isNull(events.closeApprovedAt),
        isNull(events.cancelledAt),
      ),
    )
    .orderBy(asc(events.closedAt));
  const toApprove = closed.filter((e) => canApproveClose(access, e));

  const ids = [...ended.map((e) => e.id), ...toApprove.map((e) => e.id)];
  const chairs = ended.length
    ? await db
        .select({
          eventId: eventChairs.eventId,
          memberId: eventChairs.memberId,
        })
        .from(eventChairs)
        .where(
          inArray(
            eventChairs.eventId,
            ended.map((e) => e.id),
          ),
        )
    : [];
  const credits = ids.length
    ? await db
        .select({
          eventId: eventCredits.eventId,
          requirementId: eventCredits.requirementId,
          amount: eventCredits.amount,
        })
        .from(eventCredits)
        .where(
          and(
            inArray(eventCredits.eventId, ids),
            eq(eventCredits.kind, "attending"),
          ),
        )
        .orderBy(asc(eventCredits.position))
    : [];
  const [requirementsOf, names] = await Promise.all([
    requirementsById(db, [...new Set(credits.map((c) => c.requirementId))]),
    loadMemberNames(
      db,
      toApprove.flatMap((e) => (e.closedById ? [e.closedById] : [])),
    ),
  ]);
  const creditOf = (eventId: string) =>
    credits.flatMap((c) => {
      const r = c.eventId === eventId && requirementsOf.get(c.requirementId);
      if (!r) return [];
      const amount =
        r.kind === "hours" ? formatDuration(c.amount) : String(c.amount);
      return [{ name: r.name, color: r.color, text: `${r.name} ${amount}` }];
    });

  return {
    toClose: ended.flatMap((e) => {
      const chairIds = chairs
        .filter((c) => c.eventId === e.id)
        .map((c) => c.memberId);
      if (!canCloseEvent(access, { organiserId: e.organiserId, chairIds })) {
        return [];
      }
      return [
        {
          id: e.id,
          title: e.title,
          endsAt: e.endsAt,
          mine: e.organiserId === me || chairIds.includes(me),
          onList: e.onList,
          sentAttendance: e.sentAttendance,
          credit: creditOf(e.id),
        },
      ];
    }),
    toApprove: toApprove.map((e) => ({
      id: e.id,
      title: e.title,
      closedAt: e.closedAt!,
      closedBy: (e.closedById && names.get(e.closedById)?.name) ?? "",
      approved: e.approved,
      rejected: e.rejected,
      credit: creditOf(e.id),
    })),
  };
}
