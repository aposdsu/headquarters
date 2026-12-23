import {
  and,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
} from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { getChapterSettings } from "./chapter-settings.ts";
import { now } from "./clock.ts";
import { CLOSING_KINDS, creditDecided } from "./closing.ts";
import type { Database } from "./db/index.ts";
import {
  eventAttendanceDecisions,
  eventChairCredits,
  eventCheckIns,
  eventCredits,
  events,
  eventSignUps,
} from "./db/schema.ts";
import { countsTowardProgress } from "./events.ts";

// Credit members don't have yet from a term's events: what the ones still to
// come that they're signed up for would give, and what's waiting to be counted
// from the ones that are over. An event gives its credit once its close is
// approved, and a part of a linked set once every part's is, to those who
// were at them all. Percentage requirements count events, not credit
// (attendance.ts).

export type Uncounted = { signedUp: number; waiting: number };

const NOTHING: Readonly<Uncounted> = { signedUp: 0, waiting: 0 };

type Part = {
  id: string;
  linkId: string | null;
  endsAt: Date;
  closedAt: Date | null;
  approvedAt: Date | null;
};

const PART = {
  id: events.id,
  linkId: events.linkId,
  endsAt: events.endsAt,
  closedAt: events.closedAt,
  approvedAt: events.closeApprovedAt,
};

const key = (r: { eventId: string; memberId: string }) =>
  `${r.eventId}:${r.memberId}`;

/**
 * Who is signed up for these events, what closers have decided about those on
 * their closing lists, and whether a member missed one.
 */
async function whoWasThere(
  db: Database,
  ids: readonly string[],
  memberIds?: readonly string[],
) {
  const at = now();
  const only = (memberId: AnyPgColumn) =>
    memberIds ? inArray(memberId, [...memberIds]) : undefined;
  const signUps = await db
    .select({ eventId: eventSignUps.eventId, memberId: eventSignUps.memberId })
    .from(eventSignUps)
    .where(
      and(
        inArray(eventSignUps.eventId, [...ids]),
        isNull(eventSignUps.cancelledAt),
        only(eventSignUps.memberId),
      ),
    );
  // Closing lists these too, signed up or not.
  const checkIns = await db
    .select({
      eventId: eventCheckIns.eventId,
      memberId: eventCheckIns.memberId,
    })
    .from(eventCheckIns)
    .where(
      and(
        inArray(eventCheckIns.eventId, [...ids]),
        only(eventCheckIns.memberId),
      ),
    );
  const chairs = (await getChapterSettings(db)).chairCredit
    ? await db
        .select({
          eventId: eventChairCredits.eventId,
          memberId: eventChairCredits.memberId,
        })
        .from(eventChairCredits)
        .where(
          and(
            inArray(eventChairCredits.eventId, [...ids]),
            only(eventChairCredits.memberId),
          ),
        )
    : [];
  const decisions = await db
    .select()
    .from(eventAttendanceDecisions)
    .where(
      and(
        inArray(eventAttendanceDecisions.eventId, [...ids]),
        only(eventAttendanceDecisions.memberId),
      ),
    );
  const listed = new Set([...signUps, ...checkIns, ...chairs].map(key));
  // Closing counts only the decisions on people still on its list.
  const decided = new Map(
    decisions.filter((d) => listed.has(key(d))).map((d) => [key(d), d]),
  );

  /** They weren't at a part, so the set gives them nothing. */
  const missed = (p: Part, memberId: string) => {
    const spot = key({ eventId: p.id, memberId });
    if (!p.closedAt) return p.endsAt <= at && !listed.has(spot);
    const decision = decided.get(spot)?.decision;
    return decision !== "approved" && decision !== "excused";
  };
  return { signUps, decided, missed };
}

/**
 * The linked sets among these that can't give a member credit any more,
 * because they missed a part: a closer turned them down, or a part is over
 * and they were never on its list.
 */
export async function setsMissed(
  db: Database,
  memberId: string,
  linkIds: readonly string[],
): Promise<Set<string>> {
  if (linkIds.length === 0) return new Set();
  const parts = await db
    .select(PART)
    .from(events)
    .where(and(inArray(events.linkId, [...linkIds]), countsTowardProgress));
  const { missed } = await whoWasThere(
    db,
    parts.map((p) => p.id),
    [memberId],
  );
  return new Set(
    parts.flatMap((p) => (p.linkId && missed(p, memberId) ? p.linkId : [])),
  );
}

/**
 * What's uncounted for each member on each requirement, as a lookup, for
 * these members or everyone: a fixed number of queries however many
 * requirements, events and members.
 */
export async function uncountedCredit(
  db: Database,
  window: { start: Date; end: Date },
  requirementIds: readonly string[],
  memberIds?: readonly string[],
): Promise<(requirementId: string, memberId: string) => Uncounted> {
  const found = new Map<string, Uncounted>();
  const lookup = (requirementId: string, memberId: string) =>
    found.get(`${requirementId}:${memberId}`) ?? NOTHING;
  if (requirementIds.length === 0) return lookup;

  const at = now();
  const lines = await db
    .select({
      ...PART,
      kind: eventCredits.kind,
      position: eventCredits.position,
      requirementId: eventCredits.requirementId,
      amount: eventCredits.amount,
    })
    .from(events)
    .innerJoin(eventCredits, eq(eventCredits.eventId, events.id))
    .where(
      and(
        inArray(eventCredits.requirementId, [...requirementIds]),
        inArray(eventCredits.kind, [...CLOSING_KINDS]),
        countsTowardProgress,
        gte(events.startsAt, window.start),
        lt(events.startsAt, window.end),
        // Approved on its own, an event has given its credit already.
        or(
          gt(events.endsAt, at),
          isNull(events.closeApprovedAt),
          isNotNull(events.linkId),
        ),
      ),
    );
  if (lines.length === 0) return lookup;
  const linkIds = [...new Set(lines.flatMap((l) => l.linkId ?? []))];
  const linked: Part[] = linkIds.length
    ? await db
        .select(PART)
        .from(events)
        .where(and(inArray(events.linkId, linkIds), countsTowardProgress))
    : [];
  const setOf = new Map(
    linkIds.map((id) => [id, linked.filter((p) => p.linkId === id)]),
  );
  const own = new Map<string, Part & { lines: typeof lines }>();
  for (const l of lines) {
    const e = own.get(l.id) ?? { ...l, lines: [] };
    e.lines.push(l);
    own.set(l.id, e);
  }
  const ids = [...new Set([...own.keys(), ...linked.map((p) => p.id)])];

  const { signUps, decided, missed } = await whoWasThere(db, ids, memberIds);
  const add = (
    memberId: string,
    e: Part,
    given: { requirementId: string; amount: number }[],
  ) => {
    const others = (e.linkId && setOf.get(e.linkId)) || [];
    if (others.some((p) => p.id !== e.id && missed(p, memberId))) return;
    for (const g of given) {
      const spot = `${g.requirementId}:${memberId}`;
      const sum = found.get(spot) ?? { ...NOTHING };
      sum[e.endsAt > at ? "signedUp" : "waiting"] += g.amount;
      found.set(spot, sum);
    }
  };
  for (const e of own.values()) {
    const parts = (e.linkId && setOf.get(e.linkId)) || [e];
    if (parts.every((p) => p.approvedAt)) continue;
    if (e.closedAt) {
      // The closer has said who was there, and what each of them gets.
      for (const d of decided.values()) {
        if (d.eventId !== e.id || d.decision !== "approved") continue;
        add(d.memberId, e, creditDecided(e.lines, d));
      }
      continue;
    }
    const attending = e.lines.filter((l) => l.kind === "attending");
    for (const s of signUps) {
      if (s.eventId === e.id) add(s.memberId, e, attending);
    }
  }
  return lookup;
}
