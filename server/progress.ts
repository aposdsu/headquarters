import { and, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { isBehind } from "../lib/progress-status.ts";
import { requirementsStarted } from "../lib/requirements-start.ts";
import type { RequirementColor } from "../lib/requirement-colors.ts";
import {
  against,
  countedWindow,
  NO_EVENTS,
  tallies,
  type Tally,
} from "./attendance.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterDayStart, chapterToday } from "./chapter-time.ts";
import { now } from "./clock.ts";
import { countCredits } from "./credit.ts";
import { uncountedCredit } from "./uncounted-credit.ts";
import type { Database } from "./db/index.ts";
import {
  credits,
  eventCredits,
  events,
  memberAccountTypes,
  members,
  requirementTerms,
  terms,
} from "./db/schema.ts";
import { loadAccounts } from "./dues.ts";
import { countsTowardProgress } from "./events.ts";
import { memberNameColumns, toMemberName } from "./members/name.ts";
import { can, type Access } from "./permissions/check.ts";
import {
  chapterTypes,
  effectiveTarget,
  type EffectiveTarget,
  getRequirement,
  inChapter,
  type Kind,
  listRequirements,
  memberTargets,
  targetsOf,
} from "./requirements.ts";
import { allIn } from "./in-turn.ts";

// A member's progress on each requirement, worked out from their credits
// every time it's read: nothing is stored, so adding or deleting a credit
// shows the next time a page loads.

export type ProgressStatus =
  "on-pace" | "behind" | "cant-meet" | "met" | "counter" | "not-started";

/**
 * A percentage requirement's figures, in events from the day the term's
 * requirements start. The row's target is the events needed this term and its
 * term figure the ones attended.
 */
export type Attendance = {
  /** The required percentage. */
  percent: number;
  total: number;
  done: number;
  left: number;
  /** Of those left, the ones that aren't over. */
  toCome: number;
  excused: number;
  /**
   * The events this calendar year and all time, to go with what was attended:
   * the done ones in the "so far" view, else every counted one.
   */
  yearTotal: number;
  allTimeTotal: number;
  /** The chapter shows progress over the events done so far. */
  soFar: boolean;
  /** The term is over, so no more events can be added to it. */
  ended: boolean;
};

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
  /**
   * Credit from events that are over and haven't given it yet, so hours done
   * never drop out between an event ending and someone closing it.
   */
  waiting: number;
  /**
   * Where they'd be if the term's amount were spread evenly from the day
   * requirements start to the term's last; null until then.
   */
  neededByNow: number | null;
  /**
   * What events they're signed up for this term would give, for events not
   * over yet: coming, not counted.
   */
  signedUp: number;
  /** They have credit for it this term that was added by hand. */
  hasHandCredit: boolean;
  /** What counts toward it besides events: nothing, or hand credit up to a cap. */
  blockHandCredit: boolean;
  cap: number | null;
  status: ProgressStatus;
  /**
   * Only while the status is "not-started": the day requirements start, or
   * null when nobody has chosen it.
   */
  startsOn?: string | null;
  /** Only on percentage requirements. */
  attendance?: Attendance;
};

/** The orders a member can sort their own rows in. */
export const PROGRESS_SORTS = ["behind", "needed", "name"] as const;
export type ProgressSort = (typeof PROGRESS_SORTS)[number];

const ORDER: Record<ProgressStatus, number> = {
  behind: 0,
  "cant-meet": 0,
  "on-pace": 1,
  "not-started": 1,
  met: 2,
  counter: 3,
};

/** Where a member stands on one requirement: the figures every progress row shares. */
export type Standing = Pick<
  ProgressRow,
  | "target"
  | "adjusted"
  | "term"
  | "year"
  | "allTime"
  | "waiting"
  | "neededByNow"
  | "status"
  | "startsOn"
  | "attendance"
>;

/** One member's row in a requirement's progress table. */
export type RequirementProgressRow = Standing & { memberId: string };

type Given = {
  termId: string;
  amount: number;
  createdAt: Date;
  source: string;
};

/**
 * The terms a term's figures add up (itself, its calendar year, everything
 * before it) and the share gone by between midnight on the day its
 * requirements start and midnight after its last day, in the chapter's time
 * zone: null until they start.
 */
async function termWindow(db: Database, termId: string) {
  const [allTerms, { timeZone, progressSoFar }] = await allIn(db, [
    async () =>
      db
        .select({
          id: terms.id,
          startsOn: terms.startsOn,
          endsOn: terms.endsOn,
          requirementsStartOn: terms.requirementsStartOn,
        })
        .from(terms),
    async () => getChapterSettings(db),
  ]);
  const term = allTerms.find((t) => t.id === termId);
  if (!term) return null;
  const upTo = allTerms.filter((t) => t.startsOn <= term.startsOn);
  const year = term.startsOn.slice(0, 4);
  const start = chapterDayStart(term.startsOn, timeZone);
  const end = chapterDayStart(term.endsOn, timeZone, 1);
  const paceFrom = requirementsStarted(term, chapterToday(timeZone))
    ? chapterDayStart(term.requirementsStartOn, timeZone).getTime()
    : null;
  return {
    termId,
    start,
    end,
    soFar: progressSoFar,
    ended: now() >= end,
    /** When each term's events count toward a percentage. */
    counted: upTo.flatMap((t) => countedWindow(t, timeZone) ?? []),
    upTo: upTo.map((t) => t.id),
    sameYear: new Set(
      upTo.filter((t) => t.startsOn.slice(0, 4) === year).map((t) => t.id),
    ),
    startsOn: term.requirementsStartOn,
    gone:
      paceFrom === null
        ? null
        : Math.min(
            1,
            (now().getTime() - paceFrom) / (end.getTime() - paceFrom),
          ),
  };
}

type Window = NonNullable<Awaited<ReturnType<typeof termWindow>>>;

/**
 * Where one member stands on one requirement, from their credits on it in
 * the window's terms; null when they owe nothing and have no credit.
 */
function standing(
  w: Window,
  cap: number | null,
  owed: EffectiveTarget,
  given: readonly Given[],
  waiting: number,
): Standing | null {
  // The cap on outside credit applies to each term on its own.
  const byTerm = new Map<string, number>();
  for (const termId of w.upTo) {
    const own = given.filter((c) => c.termId === termId);
    if (own.length === 0) continue;
    const counted = countCredits(
      own.map((c) => ({ ...c, fromEvent: c.source !== "hand" })),
      cap,
    ).total;
    byTerm.set(termId, counted);
  }
  const sum = (keep: (id: string) => boolean) =>
    [...byTerm].reduce((n, [id, v]) => (keep(id) ? n + v : n), 0);
  const done = byTerm.get(w.termId) ?? 0;
  const allTime = sum(() => true);
  const target = owed.amount;
  if (target === null && allTime === 0) return null;
  // Whole units, rounded up: 2.4 meetings needed by now means 3.
  const neededByNow =
    target === null || w.gone === null
      ? null
      : Math.ceil(target * w.gone - 1e-9);
  const status: ProgressStatus =
    target === null
      ? "counter"
      : done >= target
        ? "met"
        : neededByNow === null
          ? "not-started"
          : done < neededByNow
            ? "behind"
            : "on-pace";
  return {
    target,
    adjusted: owed.source === "override",
    term: done,
    year: sum((id) => w.sameYear.has(id)),
    allTime,
    waiting,
    neededByNow,
    status,
    ...(status === "not-started" && { startsOn: w.startsOn }),
  };
}

/** A member's tally for this term, with what they attended this year and all time. */
type AttendanceRecord = {
  term: Tally;
  year: Sum;
  allTime: Sum;
};
type Sum = { attended: number; total: number; done: number };

/**
 * Members' attendance for percentage requirements, as a lookup by
 * requirement: this term, and the earlier terms each was set for in which
 * they had an account type. A fixed number of queries however many
 * requirements, terms and members.
 */
async function attendanceRecords(
  db: Database,
  w: Window,
  requirementIds: readonly string[],
  memberIds: readonly string[],
): Promise<(requirementId: string) => Map<string, AttendanceRecord>> {
  const set = requirementIds.length
    ? await db
        .select({
          requirementId: requirementTerms.requirementId,
          termId: requirementTerms.termId,
        })
        .from(requirementTerms)
        .where(inArray(requirementTerms.requirementId, [...requirementIds]))
    : [];
  const windows = w.counted.filter((t) =>
    set.some((s) => s.termId === t.termId),
  );
  const typed =
    windows.some((t) => t.termId !== w.termId) && memberIds.length
      ? await db
          .select({
            memberId: memberAccountTypes.memberId,
            termId: memberAccountTypes.termId,
          })
          .from(memberAccountTypes)
          .where(inArray(memberAccountTypes.memberId, [...memberIds]))
      : [];
  const had = new Set(typed.map((t) => `${t.memberId}:${t.termId}`));
  const tallyOf = await tallies(db, requirementIds, windows, memberIds);
  return (requirementId) => {
    const records = new Map<string, AttendanceRecord>(
      memberIds.map((id) => [
        id,
        {
          term: { ...NO_EVENTS },
          year: { attended: 0, total: 0, done: 0 },
          allTime: { attended: 0, total: 0, done: 0 },
        },
      ]),
    );
    const own = windows.filter((t) =>
      set.some(
        (s) => s.requirementId === requirementId && s.termId === t.termId,
      ),
    );
    for (const window of own) {
      const counted = tallyOf(requirementId, window.termId);
      for (const [memberId, record] of records) {
        const t = counted.get(memberId)!;
        if (window.termId === w.termId) record.term = t;
        else if (!had.has(`${memberId}:${window.termId}`)) continue;
        const add = (sum: Sum) => {
          sum.attended += t.attended;
          sum.total += t.total;
          sum.done += t.done;
        };
        add(record.allTime);
        if (w.sameYear.has(window.termId)) add(record.year);
      }
    }
    return records;
  };
}

/** Where one member stands on a percentage requirement. */
function attendanceStanding(
  w: Window,
  percent: number,
  owed: EffectiveTarget,
  record: AttendanceRecord,
): Standing {
  const { term } = record;
  const { needed, behind, cantMeet } = against(percent, term);
  const started = w.gone !== null;
  const status: ProgressStatus =
    percent === 0
      ? "met"
      : !started
        ? "not-started"
        : // With no events there's nothing to have missed, and it's met only
          // once the term can't gain one.
          term.total === 0
          ? w.ended
            ? "met"
            : "on-pace"
          : term.attended >= needed
            ? "met"
            : cantMeet
              ? "cant-meet"
              : behind
                ? "behind"
                : "on-pace";
  return {
    target: needed,
    adjusted: owed.source === "override",
    term: term.attended,
    year: record.year.attended,
    allTime: record.allTime.attended,
    waiting: term.waiting,
    neededByNow: null,
    status,
    ...(status === "not-started" && { startsOn: w.startsOn }),
    attendance: {
      percent,
      total: term.total,
      done: term.done,
      left: term.left,
      toCome: term.toCome,
      excused: term.excused,
      yearTotal: w.soFar ? record.year.done : record.year.total,
      allTimeTotal: w.soFar ? record.allTime.done : record.allTime.total,
      soFar: w.soFar,
      ended: w.ended,
    },
  };
}

/**
 * A member's attendance against a percentage requirement in a term: what
 * they've attended of the events counted, how many are left, how many the
 * term needs, and whether they're behind or can't meet it.
 */
export async function percentageProgress(
  db: Database,
  memberId: string,
  requirementId: string,
  termId: string,
) {
  const [w, owed] = await allIn(db, [
    async () => termWindow(db, termId),
    async () => effectiveTarget(db, requirementId, termId, memberId),
  ]);
  const t = w
    ? (
        await tallies(
          db,
          [requirementId],
          w.counted.filter((t) => t.termId === w.termId),
          [memberId],
        )
      )(requirementId, w.termId).get(memberId)!
    : NO_EVENTS;
  return {
    attended: t.attended,
    total: t.total,
    left: t.left,
    ...against(owed.amount ?? 0, t),
  };
}

const NOTHING_OWED: EffectiveTarget = { amount: null, source: "none" };
const share = (r: Standing) => {
  // A percentage asked of no events yet is all still to do.
  if (r.attendance && r.attendance.total === 0 && r.status !== "met") return 0;
  return r.target ? r.term / r.target : 1;
};

/**
 * Whether a member is behind even once the events waiting to be counted are.
 * Their row's label goes by what's counted; telling them they're behind goes
 * by this, so nobody is chased for hours they've put in. Nothing waiting can
 * bring back a requirement they can't meet, since it's among what's left.
 */
export function behindOnceCounted(r: Standing): boolean {
  if (r.status !== "behind") return r.status === "cant-meet";
  const a = r.attendance;
  return a
    ? against(a.percent, {
        total: a.total,
        attended: r.term + r.waiting,
        left: a.left - r.waiting,
      }).behind
    : r.term + r.waiting < (r.neededByNow ?? 0);
}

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
  const [w, shown] = await allIn(db, [
    async () => termWindow(db, where.termId),
    async () => listRequirements(db, where.termId),
  ]);
  if (!w || shown.length === 0) return [];

  const [owed, given, toCome] = await allIn(db, [
    async () =>
      memberTargets(
        db,
        shown.map((r) => r.id),
        where.termId,
        where.memberId,
      ),
    async () =>
      db
        .select({
          requirementId: credits.requirementId,
          termId: credits.termId,
          amount: credits.amount,
          createdAt: credits.createdAt,
          source: credits.source,
        })
        .from(credits)
        .where(
          and(
            eq(credits.memberId, where.memberId),
            inArray(
              credits.requirementId,
              shown.map((r) => r.id),
            ),
            inArray(credits.termId, w.upTo),
          ),
        ),
    async () =>
      uncountedCredit(
        db,
        w,
        shown.flatMap((r) => (r.kind === "percentage" ? [] : r.id)),
        [where.memberId],
      ),
  ]);
  // Every percentage requirement they owe, read at once.
  const recordsOf = await attendanceRecords(
    db,
    w,
    shown.flatMap((r) =>
      r.kind === "percentage" && owed.get(r.id)!.amount !== null ? r.id : [],
    ),
    [where.memberId],
  );

  const rows: ProgressRow[] = [];
  for (const r of shown) {
    let s: Standing | null;
    let coming = toCome(r.id, where.memberId);
    const target = owed.get(r.id)!;
    if (r.kind === "percentage") {
      const percent = target.amount;
      if (percent === null) continue;
      const record = recordsOf(r.id).get(where.memberId)!;
      s = attendanceStanding(w, percent, target, record);
      coming = record.term;
    } else {
      s = standing(
        w,
        r.cap,
        target,
        given.filter((c) => c.requirementId === r.id),
        coming.waiting,
      );
    }
    if (!s) continue;
    rows.push({
      requirementId: r.id,
      name: r.name,
      color: r.color,
      kind: r.kind,
      ...s,
      signedUp: coming.signedUp,
      hasHandCredit: given.some(
        (c) =>
          c.requirementId === r.id &&
          c.termId === w.termId &&
          c.source === "hand",
      ),
      blockHandCredit: r.blockHandCredit,
      cap: r.cap,
    });
  }
  return sortProgress(rows, "behind");
}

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

/**
 * Everyone's progress on one requirement in a term: a row for each member
 * still in the chapter who owes it, and for any who owe nothing but have
 * credit on it. The same figures as memberProgress, read for the whole
 * requirement at once (a fixed number of queries, however many members).
 * Least done first.
 */
export async function requirementProgress(
  db: Database,
  where: { requirementId: string; termId: string },
  as?: RequirementAs,
): Promise<RequirementProgressRow[]> {
  const all = await requirementsProgress(
    db,
    { requirementIds: [where.requirementId], termId: where.termId },
    as,
  );
  return all.get(where.requirementId) ?? [];
}

/** The figures in the box beside one requirement's progress table. */
export type RequirementTotals = {
  members: number;
  /** Includes the members who can't meet it. */
  behind: number;
  cantMeet: number;
  onPace: number;
  met: number;
  /** Credit added in the last 7 days, in the requirement's unit. */
  creditThisWeek: number;
  /** Percentage requirements only: events done of the term's events. */
  eventsSoFar: { done: number; total: number } | null;
};

/**
 * The term's own events for a percentage requirement, and how many are done:
 * every counted event, whoever it was open to or excused.
 */
async function termEvents(
  db: Database,
  where: { requirementId: string; termId: string },
) {
  const w = await termWindow(db, where.termId);
  const window = w?.counted.find((c) => c.termId === where.termId);
  if (!window) return { done: 0, total: 0 };
  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      done: sql<number>`count(${events.closeApprovedAt})::int`,
    })
    .from(events)
    .innerJoin(
      eventCredits,
      and(
        eq(eventCredits.eventId, events.id),
        eq(eventCredits.kind, "attending"),
        eq(eventCredits.position, 0),
      ),
    )
    .where(
      and(
        eq(eventCredits.requirementId, where.requirementId),
        countsTowardProgress,
        gte(events.startsAt, window.start),
        lt(events.startsAt, window.end),
      ),
    );
  return { done: row?.done ?? 0, total: row?.total ?? 0 };
}

/** The totals over the same members requirementProgress lists. */
export async function requirementTotals(
  db: Database,
  where: { requirementId: string; termId: string },
): Promise<RequirementTotals> {
  const [rows, [week], requirement] = await allIn(db, [
    () => requirementProgress(db, where),
    () =>
      db
        .select({ sum: sql<number>`coalesce(sum(${credits.amount}), 0)::int` })
        .from(credits)
        .where(
          and(
            eq(credits.requirementId, where.requirementId),
            eq(credits.termId, where.termId),
            gte(credits.createdAt, new Date(now().getTime() - 7 * 86_400_000)),
            inChapter(db, credits.memberId),
          ),
        ),
    () => getRequirement(db, where.requirementId, where.termId),
  ]);
  return {
    members: rows.length,
    behind: rows.filter((r) => isBehind(r.status)).length,
    cantMeet: rows.filter((r) => r.status === "cant-meet").length,
    onPace: rows.filter(
      (r) => r.status === "on-pace" || r.status === "not-started",
    ).length,
    met: rows.filter((r) => r.status === "met").length,
    creditThisWeek: week?.sum ?? 0,
    eventsSoFar:
      requirement?.kind === "percentage" ? await termEvents(db, where) : null,
  };
}

/** A requirement as a form would save it, to see where members would stand. */
export type RequirementAs = {
  kind: Kind;
  cap: number | null;
  /** Each account type's own amount this term, by account type id. */
  own: Map<string, number>;
  /** Whether members' adjustments stay, which a new kind drops. */
  adjusted: boolean;
};

/**
 * What saving a requirement like this would do, worked out as its progress
 * table is: how many more members would be behind (below 0 for fewer), and
 * for how many a different amount of credit would count.
 */
export async function progressChange(
  db: Database,
  where: { requirementId: string; termId: string },
  as: RequirementAs,
): Promise<{ moreBehind: number; recounted: number }> {
  const before = await requirementProgress(db, where);
  const after = await requirementProgress(db, where, as);
  const behind = (rows: RequirementProgressRow[]) =>
    rows.filter((r) => isBehind(r.status)).length;
  // Someone who owes nothing has no row once none of their credit counts.
  const amounts = (rows: RequirementProgressRow[]) =>
    new Map(rows.map((r) => [r.memberId, r.allTime]));
  const [was, will] = [amounts(before), amounts(after)];
  return {
    moreBehind: behind(after) - behind(before),
    recounted: [...new Set([...was.keys(), ...will.keys()])].filter(
      (id) => (was.get(id) ?? 0) !== (will.get(id) ?? 0),
    ).length,
  };
}

/**
 * Each requirement's progress rows in a term, by requirement id (see
 * requirementProgress), in a fixed number of queries however many
 * requirements and members. A requirement not set for the term has none.
 */
export async function requirementsProgress(
  db: Database,
  where: { requirementIds: readonly string[]; termId: string },
  as?: RequirementAs,
): Promise<Map<string, RequirementProgressRow[]>> {
  const result = new Map<string, RequirementProgressRow[]>();
  if (where.requirementIds.length === 0) return result;
  const [w, set, owedOf, given] = await allIn(db, [
    async () => termWindow(db, where.termId),
    async () => listRequirements(db, where.termId),
    async () =>
      targetsOf(db, where.requirementIds, where.termId, undefined, as),
    async () =>
      db
        .select({
          requirementId: credits.requirementId,
          memberId: credits.memberId,
          termId: credits.termId,
          amount: credits.amount,
          createdAt: credits.createdAt,
          source: credits.source,
        })
        .from(credits)
        .where(
          and(
            inArray(credits.requirementId, [...where.requirementIds]),
            inChapter(db, credits.memberId),
          ),
        ),
  ]);
  if (!w) return result;
  const shown = set
    .filter((r) => where.requirementIds.includes(r.id))
    .map((r) => (as ? { ...r, kind: as.kind, cap: as.cap } : r));
  const percentages = shown.filter((r) => r.kind === "percentage");
  const recordsOf = await attendanceRecords(
    db,
    w,
    percentages.map((r) => r.id),
    [...new Set(percentages.flatMap((r) => [...owedOf.get(r.id)!.keys()]))],
  );
  const uncounted = await uncountedCredit(
    db,
    w,
    shown.flatMap((r) => (r.kind === "percentage" ? [] : r.id)),
  );
  const inWindow = new Set(w.upTo);
  for (const r of shown) {
    const owed = owedOf.get(r.id)!;
    if (r.kind === "percentage") {
      const records = recordsOf(r.id);
      const rows = [...owed].flatMap(([memberId, target]) =>
        target.amount === null
          ? []
          : [
              {
                memberId,
                ...attendanceStanding(
                  w,
                  target.amount,
                  target,
                  records.get(memberId)!,
                ),
              },
            ],
      );
      result.set(
        r.id,
        rows.sort((a, b) => share(a) - share(b)),
      );
      continue;
    }
    const byMember = new Map<string, Given[]>();
    for (const c of given) {
      if (c.requirementId !== r.id || !inWindow.has(c.termId)) continue;
      byMember.set(c.memberId, [...(byMember.get(c.memberId) ?? []), c]);
    }
    const ids = new Set([...owed.keys(), ...byMember.keys()]);
    const rows = [...ids].flatMap((memberId): RequirementProgressRow[] => {
      const s = standing(
        w,
        r.cap,
        owed.get(memberId) ?? NOTHING_OWED,
        byMember.get(memberId) ?? [],
        uncounted(r.id, memberId).waiting,
      );
      return s ? [{ memberId, ...s }] : [];
    });
    result.set(
      r.id,
      rows.sort((a, b) => share(a) - share(b)),
    );
  }
  return result;
}

/**
 * How many members are behind on each requirement in a term, by requirement
 * id: the rows of its progress table (requirementProgress) that are behind or
 * can no longer be met. A counter-only requirement has nobody behind.
 */
export async function behindCounts(
  db: Database,
  termId: string,
  requirementIds: readonly string[],
): Promise<Map<string, number>> {
  const standings = await requirementsProgress(db, { requirementIds, termId });
  return new Map(
    requirementIds.map((id) => [
      id,
      (standings.get(id) ?? []).filter((s) => isBehind(s.status)).length,
    ]),
  );
}

/** A requirement's column in the Member progress report. */
export type ProgressReportRequirement = {
  requirementId: string;
  name: string;
  kind: Kind;
  color: RequirementColor;
};

/** One member's row in the Member progress report. */
export type ProgressReportRow = {
  memberId: string;
  /** "Ava Lin". */
  name: string;
  initials: string;
  /** Their account type's name this term; null without one. */
  accountType: string | null;
  accountTypeId: string | null;
  /** How many requirements they are behind on. */
  behindOn: number;
  /** Where they stand on each requirement they owe or have credit on. */
  progress: Record<string, Standing>;
  /** What they still owe in dues and fees: only for a viewer who manages them. */
  owedCents?: number;
};

export type ProgressReport = {
  requirements: ProgressReportRequirement[];
  members: ProgressReportRow[];
};

/**
 * Member progress: every member still in the chapter who owes a requirement
 * set for the term, or has credit on one, with where they stand on each
 * (the same figures as memberProgress). Most behind first, then by name.
 * Checks no permission; `access` only decides whether what a member still
 * owes in dues and fees is in the rows.
 */
export async function progressReport(
  db: Database,
  access: Access,
  termId: string,
): Promise<ProgressReport> {
  const requirements = await listRequirements(db, termId);
  if (requirements.length === 0) return { requirements: [], members: [] };

  const byRequirement = await requirementsProgress(db, {
    requirementIds: requirements.map((r) => r.id),
    termId,
  });
  const standings = requirements.map((r) => byRequirement.get(r.id) ?? []);
  const ids = [
    ...new Set(standings.flatMap((rows) => rows.map((s) => s.memberId))),
  ];
  const [people, types, accounts] = await allIn(db, [
    async () =>
      ids.length === 0
        ? []
        : db
            .select({
              ...memberNameColumns,
              accountTypeId: memberAccountTypes.accountTypeId,
            })
            .from(members)
            .leftJoin(
              memberAccountTypes,
              and(
                eq(memberAccountTypes.memberId, members.id),
                eq(memberAccountTypes.termId, termId),
              ),
            )
            .where(and(inArray(members.id, ids), isNull(members.removedAt))),
    async () => chapterTypes(db),
    async () =>
      can(access, "manage-dues-and-fees") && ids.length > 0
        ? loadAccounts(db, ids)
        : null,
  ]);
  const typeName = new Map(types.map((t) => [t.id, t.name]));

  const standingOf = standings.map(
    (rows) => new Map(rows.map((s) => [s.memberId, s])),
  );
  const rows = people.map((p): ProgressReportRow => {
    const progress: Record<string, Standing> = {};
    requirements.forEach((r, i) => {
      const found = standingOf[i]!.get(p.id);
      if (found) {
        const { memberId: _member, ...standing } = found;
        progress[r.id] = standing;
      }
    });
    const named = toMemberName(p);
    return {
      memberId: p.id,
      name: named.name,
      initials: named.initials,
      accountType: (p.accountTypeId && typeName.get(p.accountTypeId)) || null,
      accountTypeId: p.accountTypeId,
      // A requirement that can no longer be met is behind, and worse.
      behindOn: Object.values(progress).filter((s) => isBehind(s.status))
        .length,
      progress,
      ...(accounts
        ? { owedCents: Math.max(0, accounts.get(p.id)?.owedCents ?? 0) }
        : {}),
    };
  });
  return {
    requirements: requirements.map((r) => ({
      requirementId: r.id,
      name: r.name,
      kind: r.kind,
      color: r.color,
    })),
    members: rows.sort(
      (a, b) => b.behindOn - a.behindOn || a.name.localeCompare(b.name),
    ),
  };
}
