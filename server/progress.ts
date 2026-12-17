import { and, eq, gt, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import type { RequirementColor } from "../lib/requirement-colors.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterDayStart } from "./chapter-time.ts";
import { now } from "./clock.ts";
import { countCredits } from "./credit.ts";
import type { Database } from "./db/index.ts";
import {
  credits,
  eventCredits,
  members,
  events,
  eventSignUps,
  terms,
} from "./db/schema.ts";
import {
  effectiveTarget,
  type Kind,
  listRequirements,
} from "./requirements.ts";

// A member's progress on each requirement, worked out from their credits
// every time it's read: nothing is stored, so adding or deleting a credit
// shows the next time a page loads.

export type ProgressStatus = "on-pace" | "behind" | "met" | "counter";

export type ProgressRow = {
  requirementId: string;
  name: string;
  color: RequirementColor;
  kind: Kind;
  /** What they owe this term, in the kind's unit; null when they owe nothing. */
  target: number | null;
  /** The requirement's owner changed their amount for this term. Never the reason. */
  adjusted: boolean;
  /** Credit that counts, in the kind's unit: this term, this calendar year, all time. */
  term: number;
  year: number;
  allTime: number;
  /** Where they'd be if the term's amount were spread evenly over the term. */
  neededByNow: number | null;
  /**
   * What events they're signed up for this term would give, for events not
   * over yet: coming, not counted.
   */
  signedUp: number;
  /** What counts toward it besides events: nothing, or hand credit up to a cap. */
  blockHandCredit: boolean;
  cap: number | null;
  status: ProgressStatus;
};

/** The orders a member can sort their own rows in. */
export const PROGRESS_SORTS = ["behind", "needed", "name"] as const;
export type ProgressSort = (typeof PROGRESS_SORTS)[number];

const ORDER: Record<ProgressStatus, number> = {
  behind: 0,
  "on-pace": 1,
  met: 2,
  counter: 3,
};

/**
 * A member's progress in a term: a row for each requirement set for it that
 * they owe, and for any they owe nothing on but have credit for (a counter).
 * "This year" is the terms starting in the same calendar year, up to this
 * one; "all time" is every term up to this one. Most behind first.
 */
export async function memberProgress(
  db: Database,
  where: { memberId: string; termId: string },
): Promise<ProgressRow[]> {
  const [allTerms, all, { timeZone }] = await Promise.all([
    db
      .select({ id: terms.id, startsOn: terms.startsOn, endsOn: terms.endsOn })
      .from(terms),
    listRequirements(db, where.termId),
    getChapterSettings(db),
  ]);
  const term = allTerms.find((t) => t.id === where.termId);
  // ponytail: percentage requirements are left out until percentage targets
  // are built; they count attendance, not credit.
  const shown = all.filter((r) => r.kind !== "percentage");
  if (!term || shown.length === 0) return [];
  const upTo = allTerms.filter((t) => t.startsOn <= term.startsOn);
  const sameYear = new Set(
    upTo
      .filter((t) => t.startsOn.slice(0, 4) === term.startsOn.slice(0, 4))
      .map((t) => t.id),
  );

  // Midnight at each end of the term, in the chapter's time zone.
  const start = chapterDayStart(term.startsOn, timeZone);
  const end = chapterDayStart(term.endsOn, timeZone, 1);

  const [targets, given, coming] = await Promise.all([
    Promise.all(
      shown.map((r) => effectiveTarget(db, r.id, where.termId, where.memberId)),
    ),
    db
      .select({
        requirementId: credits.requirementId,
        termId: credits.termId,
        amount: credits.amount,
        createdAt: credits.createdAt,
      })
      .from(credits)
      .where(
        and(
          eq(credits.memberId, where.memberId),
          inArray(
            credits.requirementId,
            shown.map((r) => r.id),
          ),
          inArray(
            credits.termId,
            upTo.map((t) => t.id),
          ),
        ),
      ),
    // Credit for attending the term's events they're signed up for that
    // aren't over yet.
    db
      .select({
        requirementId: eventCredits.requirementId,
        amount: sql<number>`sum(${eventCredits.amount})::int`,
      })
      .from(eventSignUps)
      .innerJoin(events, eq(events.id, eventSignUps.eventId))
      .innerJoin(eventCredits, eq(eventCredits.eventId, events.id))
      .where(
        and(
          eq(eventSignUps.memberId, where.memberId),
          isNull(eventSignUps.cancelledAt),
          eq(eventCredits.kind, "attending"),
          gte(events.startsAt, start),
          lt(events.startsAt, end),
          gt(events.endsAt, now()),
        ),
      )
      .groupBy(eventCredits.requirementId),
  ]);
  const signedUp = new Map(coming.map((c) => [c.requirementId, c.amount]));

  // The share of the term gone by, from midnight on its first day to
  // midnight after its last.
  const gone = Math.min(
    1,
    Math.max(
      0,
      (now().getTime() - start.getTime()) / (end.getTime() - start.getTime()),
    ),
  );

  const rows = shown.flatMap((r, i): ProgressRow[] => {
    // The cap on outside credit applies to each term on its own.
    const byTerm = new Map<string, number>();
    for (const t of upTo) {
      const own = given.filter(
        (c) => c.requirementId === r.id && c.termId === t.id,
      );
      if (own.length === 0) continue;
      const counted = countCredits(
        own.map((c) => ({ ...c, fromEvent: false })),
        r.cap,
      ).total;
      byTerm.set(t.id, counted);
    }
    const sum = (ids: (id: string) => boolean) =>
      [...byTerm].reduce((n, [id, v]) => (ids(id) ? n + v : n), 0);
    const done = byTerm.get(term.id) ?? 0;
    const allTime = sum(() => true);
    const target = targets[i]!.amount;
    if (target === null && allTime === 0) return [];
    // Whole units, rounded up: 2.4 meetings needed by now means 3.
    const neededByNow =
      target === null ? null : Math.ceil(target * gone - 1e-9);
    const status: ProgressStatus =
      target === null
        ? "counter"
        : done >= target
          ? "met"
          : done < neededByNow!
            ? "behind"
            : "on-pace";
    return [
      {
        requirementId: r.id,
        name: r.name,
        color: r.color,
        kind: r.kind,
        target,
        adjusted: targets[i]!.source === "override",
        term: done,
        year: sum((id) => sameYear.has(id)),
        allTime,
        neededByNow,
        signedUp: signedUp.get(r.id) ?? 0,
        blockHandCredit: r.blockHandCredit,
        cap: r.cap,
        status,
      },
    ];
  });
  return sortProgress(rows, "behind");
}

/** The share of the required amount done; a counter counts as all done. */
const share = (r: ProgressRow) => (r.target ? r.term / r.target : 1);

/**
 * Rows in a member's chosen order: most behind first (behind, then the
 * least done), most still needed (the biggest share of the required amount
 * left), or by name.
 */
export function sortProgress(
  rows: ProgressRow[],
  sort: ProgressSort,
): ProgressRow[] {
  const byName = (a: ProgressRow, b: ProgressRow) =>
    a.name.localeCompare(b.name);
  const order =
    sort === "name"
      ? byName
      : sort === "needed"
        ? (a: ProgressRow, b: ProgressRow) =>
            share(a) - share(b) || byName(a, b)
        : (a: ProgressRow, b: ProgressRow) =>
            ORDER[a.status] - ORDER[b.status] ||
            share(a) - share(b) ||
            byName(a, b);
  return [...rows].sort(order);
}

/** The order a member chose for their own rows. */
export async function ownProgressSort(
  db: Database,
  memberId: string,
): Promise<ProgressSort> {
  const [me] = await db
    .select({ sort: members.progressSort })
    .from(members)
    .where(eq(members.id, memberId));
  const sort = me?.sort;
  return PROGRESS_SORTS.find((s) => s === sort) ?? "behind";
}
