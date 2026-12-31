import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import {
  eventsWithCalendar,
  loadCalendarAudiences,
  whoCanSeeCalendar,
} from "./calendars.ts";
import type { Database } from "./db/index.ts";
import {
  credits,
  eventChairs,
  events,
  eventSignUps,
  requirementParts,
  requirements,
} from "./db/schema.ts";
import { canSeeEvent, suggestionColumns, suggestionOf } from "./events.ts";
import { loadMemberNames } from "./members/name.ts";
import { loadPhotoUrls } from "./members/photos.ts";
import type { Access } from "./permissions/check.ts";
import { allIn } from "./in-turn.ts";

// How a member's credits on one requirement in one term add up to progress.
// Every credit is stored at the amount it was given; what counts is worked
// out here when a page loads, never stored. Credit from events always counts
// in full. Credit added by hand counts up to the requirement's cap on outside
// credit, in the order it was added, so deleting an earlier hand credit lets
// a later one count.

export type CountableCredit = {
  /** In the requirement's unit: minutes for hours. */
  amount: number;
  fromEvent: boolean;
  createdAt: Date;
};

/**
 * How much of each credit counts, in the order given, and their total. Pass
 * one member's credits for one requirement and term; `cap` is the
 * requirement's cap on outside credit, null for none.
 */
export function countCredits(
  credits: readonly CountableCredit[],
  cap: number | null,
): { counted: number[]; total: number } {
  const byTime = credits
    .map((c, i) => ({ c, i }))
    .sort((a, b) => a.c.createdAt.getTime() - b.c.createdAt.getTime());
  const counted = new Array<number>(credits.length).fill(0);
  let handSoFar = 0;
  for (const { c, i } of byTime) {
    if (c.fromEvent || cap === null) {
      counted[i] = c.amount;
      continue;
    }
    counted[i] = Math.min(c.amount, Math.max(0, cap - handSoFar));
    handSoFar += c.amount;
  }
  return { counted, total: counted.reduce((a, b) => a + b, 0) };
}

/** One credit as the Credit tab and a member's page show it. */
export type CreditRow = {
  id: string;
  memberId: string;
  memberName: string;
  memberInitials: string;
  memberPhotoUrl: string | null;
  /** In the requirement's unit, as it was given. */
  amount: number;
  /** How much of it counts towards progress, after the cap. */
  counted: number;
  fromEvent: boolean;
  /** The event it came from; null for hand credit, or one the viewer can't see. */
  event: { id: string; title: string } | null;
  partName: string | null;
  /** Who added it by hand; null once they're gone, or for event credit. */
  addedBy: string | null;
  note: string | null;
  createdAt: Date;
};

/**
 * A requirement's credits in a term, newest first, each with how much of it
 * counts. Leave `memberId` out for everyone's. Pass the `viewer` for the names
 * of the events it came from.
 */
export async function listCredits(
  db: Database,
  where: {
    requirementId: string;
    termId: string;
    memberId?: string;
    viewer?: Access;
  },
): Promise<CreditRow[]> {
  const [req] = await db
    .select({ cap: requirements.outsideCap })
    .from(requirements)
    .where(eq(requirements.id, where.requirementId));
  if (!req) return [];
  const rows = await db
    .select({
      id: credits.id,
      memberId: credits.memberId,
      amount: credits.amount,
      partName: requirementParts.name,
      addedById: credits.addedByMemberId,
      note: credits.note,
      createdAt: credits.createdAt,
      source: credits.source,
      eventId: credits.eventId,
    })
    .from(credits)
    .leftJoin(requirementParts, eq(requirementParts.id, credits.partId))
    .where(
      and(
        eq(credits.requirementId, where.requirementId),
        eq(credits.termId, where.termId),
        where.memberId ? eq(credits.memberId, where.memberId) : undefined,
      ),
    )
    .orderBy(desc(credits.createdAt), desc(credits.id));

  const [names, photos] = await allIn(db, [
    async () =>
      loadMemberNames(db, [
        ...new Set(
          rows.flatMap((r) =>
            r.addedById ? [r.memberId, r.addedById] : [r.memberId],
          ),
        ),
      ]),
    async () =>
      loadPhotoUrls(db, [...new Set(rows.map((r) => r.memberId))], "small"),
  ]);
  const seen = where.viewer
    ? await eventsSeen(db, where.viewer, [
        ...new Set(rows.flatMap((r) => r.eventId ?? [])),
      ])
    : new Map<string, string>();
  // Credit from closing an event or a linked set always counts in full.
  const shaped = rows.map((r) => ({ ...r, fromEvent: r.source !== "hand" }));
  const counted = new Map<string, number>();
  for (const memberId of new Set(rows.map((r) => r.memberId))) {
    const own = shaped.filter((r) => r.memberId === memberId);
    const c = countCredits(own, req.cap).counted;
    own.forEach((r, i) => counted.set(r.id, c[i]));
  }
  return shaped.map((r) => ({
    id: r.id,
    memberId: r.memberId,
    memberName: names.get(r.memberId)?.name ?? "",
    memberInitials: names.get(r.memberId)?.initials ?? "",
    memberPhotoUrl: photos.get(r.memberId) ?? null,
    amount: r.amount,
    counted: counted.get(r.id) ?? r.amount,
    fromEvent: r.fromEvent,
    event:
      r.eventId && seen.has(r.eventId)
        ? { id: r.eventId, title: seen.get(r.eventId)! }
        : null,
    partName: r.partName,
    addedBy: r.addedById ? (names.get(r.addedById)?.name ?? null) : null,
    note: r.note,
    createdAt: r.createdAt,
  }));
}

/** The titles, by id, of the events among these that the viewer may see. */
async function eventsSeen(
  db: Database,
  viewer: Access,
  ids: string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const [rows, chairs, onCalendar, audiences, theirs] = await allIn(db, [
    async () =>
      db
        .select({
          id: events.id,
          title: events.title,
          whoCanSee: events.whoCanSee,
          organiserId: events.organiserMemberId,
          ...suggestionColumns,
        })
        .from(events)
        .where(inArray(events.id, ids)),
    async () =>
      db
        .select({
          eventId: eventChairs.eventId,
          memberId: eventChairs.memberId,
        })
        .from(eventChairs)
        .where(inArray(eventChairs.eventId, ids)),
    async () => eventsWithCalendar(db).where(inArray(events.id, ids)),
    async () => loadCalendarAudiences(db),
    async () =>
      db
        .select({ eventId: eventSignUps.eventId })
        .from(eventSignUps)
        .where(
          and(
            inArray(eventSignUps.eventId, ids),
            eq(eventSignUps.memberId, viewer.memberId),
            isNull(eventSignUps.cancelledAt),
          ),
        ),
  ]);
  const calendarOf = new Map(onCalendar.map((c) => [c.eventId, c.calendarId]));
  const signedUp = new Set(theirs.map((s) => s.eventId));
  return new Map(
    rows
      .filter((r) => {
        const calendarId = calendarOf.get(r.id) ?? null;
        return canSeeEvent(viewer, {
          whoCanSee: r.whoCanSee ?? "everyone",
          calendarId,
          calendarWhoCanSee: whoCanSeeCalendar(audiences, calendarId),
          organiserId: r.organiserId,
          chairIds: chairs
            .filter((c) => c.eventId === r.id)
            .map((c) => c.memberId),
          signedUpIds: signedUp.has(r.id) ? [viewer.memberId] : [],
          suggestion: suggestionOf(r),
        });
      })
      .map((r) => [r.id, r.title]),
  );
}

/** A member's progress on a requirement in a term, in its unit. */
export async function memberCredit(
  db: Database,
  where: { memberId: string; requirementId: string; termId: string },
): Promise<number> {
  const rows = await listCredits(db, where);
  return rows.reduce((sum, r) => sum + r.counted, 0);
}

/** Credit added by hand so far, by member, for the "only 1h counts" warning. */
export function handCreditByMember(rows: CreditRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) {
    if (!r.fromEvent) out[r.memberId] = (out[r.memberId] ?? 0) + r.amount;
  }
  return out;
}
