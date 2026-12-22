import { and, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import type { RequirementColor } from "../lib/requirement-colors.ts";
import { against, NO_EVENTS, tallies, type Tally } from "./attendance.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterDayStart } from "./chapter-time.ts";
import { now } from "./clock.ts";
import { creditKey } from "./closing.ts";
import { countCredits } from "./credit.ts";
import type { Database } from "./db/index.ts";
import {
  credits,
  eventAttendanceDecisions,
  eventCredits,
  events,
  eventSignUps,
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
  inChapter,
  type Kind,
  listRequirements,
  memberTargets,
  targetsOf,
} from "./requirements.ts";

// A member's progress on each requirement, worked out from their credits
// every time it's read: nothing is stored, so adding or deleting a credit
// shows the next time a page loads.

export type ProgressStatus =
  "on-pace" | "behind" | "cant-meet" | "met" | "counter";

/**
 * A percentage requirement's figures, in events. The row's target is the
 * events needed this term and its term figure the ones attended.
 */
export type Attendance = {
  /** The required percentage. */
  percent: number;
  total: number;
  done: number;
  left: number;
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
  /** Where they'd be if the term's amount were spread evenly over the term. */
  neededByNow: number | null;
  /**
   * What events they're signed up for this term would give, for events not
   * over yet: coming, not counted.
   */
  signedUp: number;
  /**
   * The same from events that are over and haven't given their credit yet, so
   * hours done never drop out between an event ending and someone closing it.
   */
  waiting: number;
  /** What counts toward it besides events: nothing, or hand credit up to a cap. */
  blockHandCredit: boolean;
  cap: number | null;
  status: ProgressStatus;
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
  | "neededByNow"
  | "status"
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
 * before it) and the share of it gone by, from midnight on its first day to
 * midnight after its last, in the chapter's time zone.
 */
async function termWindow(db: Database, termId: string) {
  const [allTerms, { timeZone, progressSoFar }] = await Promise.all([
    db
      .select({ id: terms.id, startsOn: terms.startsOn, endsOn: terms.endsOn })
      .from(terms),
    getChapterSettings(db),
  ]);
  const term = allTerms.find((t) => t.id === termId);
  if (!term) return null;
  const upTo = allTerms.filter((t) => t.startsOn <= term.startsOn);
  const year = term.startsOn.slice(0, 4);
  const dates = (t: (typeof allTerms)[number]) => ({
    termId: t.id,
    start: chapterDayStart(t.startsOn, timeZone),
    end: chapterDayStart(t.endsOn, timeZone, 1),
  });
  const { start, end } = dates(term);
  return {
    termId,
    start,
    end,
    soFar: progressSoFar,
    ended: now() >= end,
    windows: upTo.map(dates),
    upTo: upTo.map((t) => t.id),
    sameYear: new Set(
      upTo.filter((t) => t.startsOn.slice(0, 4) === year).map((t) => t.id),
    ),
    gone: Math.min(
      1,
      Math.max(
        0,
        (now().getTime() - start.getTime()) / (end.getTime() - start.getTime()),
      ),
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
    target === null ? null : Math.ceil(target * w.gone - 1e-9);
  const status: ProgressStatus =
    target === null
      ? "counter"
      : done >= target
        ? "met"
        : done < neededByNow!
          ? "behind"
          : "on-pace";
  return {
    target,
    adjusted: owed.source === "override",
    term: done,
    year: sum((id) => w.sameYear.has(id)),
    allTime,
    neededByNow,
    status,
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
  const windows = w.windows.filter((t) =>
    set.some((s) => s.termId === t.termId),
  );
  const typed =
    windows.length > 1 && memberIds.length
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
  const status: ProgressStatus =
    percent === 0
      ? "met"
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
    neededByNow: null,
    status,
    attendance: {
      percent,
      total: term.total,
      done: term.done,
      left: term.left,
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
  const [w, owed] = await Promise.all([
    termWindow(db, termId),
    effectiveTarget(db, requirementId, termId, memberId),
  ]);
  const t = w
    ? (await tallies(db, [requirementId], [w], [memberId]))(
        requirementId,
        w.termId,
      ).get(memberId)!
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
 * What attending the term's events they're signed up for would give, by
 * requirement, for the credit they don't have yet: events still to come, and
 * ones that are over. An event over is waiting until its close is approved, or
 * in a linked set until every part's is, unless a closer has already marked
 * them as not there. Percentage requirements count events instead (tallies).
 */
async function signUpCredit(
  db: Database,
  w: Window,
  memberId: string,
): Promise<Map<string, { signedUp: number; waiting: number }>> {
  const theirs = and(
    eq(eventAttendanceDecisions.eventId, events.id),
    eq(eventAttendanceDecisions.memberId, memberId),
  );
  const closing = {
    linkId: events.linkId,
    closedAt: events.closedAt,
    approvedAt: events.closeApprovedAt,
    decision: eventAttendanceDecisions.decision,
  };
  const rows = await db
    .select({
      ...closing,
      endsAt: events.endsAt,
      amounts: eventAttendanceDecisions.amounts,
      requirementId: eventCredits.requirementId,
      position: eventCredits.position,
      amount: eventCredits.amount,
    })
    .from(eventSignUps)
    .innerJoin(events, eq(events.id, eventSignUps.eventId))
    .innerJoin(eventCredits, eq(eventCredits.eventId, events.id))
    .leftJoin(eventAttendanceDecisions, theirs)
    .where(
      and(
        eq(eventSignUps.memberId, memberId),
        isNull(eventSignUps.cancelledAt),
        eq(eventCredits.kind, "attending"),
        countsTowardProgress,
        gte(events.startsAt, w.start),
        lt(events.startsAt, w.end),
      ),
    );
  const at = now();
  const over = rows.filter((r) => r.endsAt <= at);
  const linkIds = [...new Set(over.flatMap((r) => r.linkId ?? []))];
  const linked = linkIds.length
    ? await db
        .select(closing)
        .from(events)
        .leftJoin(eventAttendanceDecisions, theirs)
        .where(and(inArray(events.linkId, linkIds), countsTowardProgress))
    : [];

  const found = new Map<string, { signedUp: number; waiting: number }>();
  for (const r of rows) {
    const sum = found.get(r.requirementId) ?? { signedUp: 0, waiting: 0 };
    found.set(r.requirementId, sum);
    if (r.endsAt > at) {
      sum.signedUp += r.amount;
      continue;
    }
    const parts = r.linkId ? linked.filter((p) => p.linkId === r.linkId) : [r];
    const given = parts.every((p) => p.approvedAt);
    // An excused part counts toward its set, but gives nothing of its own.
    const missed =
      (r.closedAt && r.decision !== "approved") ||
      parts.some(
        (p) =>
          p.closedAt && p.decision !== "approved" && p.decision !== "excused",
      );
    if (given || missed) continue;
    // Until the close, a closer's changes to the amount aren't final.
    const changed =
      r.closedAt && r.amounts?.[creditKey("attending", r.position)];
    sum.waiting += changed ?? r.amount;
  }
  return found;
}

/**
 * Whether a member is behind even once the events waiting to be counted are.
 * Their row's label goes by what's counted; telling them they're behind goes
 * by this, so nobody is chased for hours they've put in.
 */
export function behindOnceCounted(r: ProgressRow): boolean {
  if (r.status !== "behind") return false;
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
  const [w, shown] = await Promise.all([
    termWindow(db, where.termId),
    listRequirements(db, where.termId),
  ]);
  if (!w || shown.length === 0) return [];

  const [owed, given, toCome] = await Promise.all([
    memberTargets(
      db,
      shown.map((r) => r.id),
      where.termId,
      where.memberId,
    ),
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
    signUpCredit(db, w, where.memberId),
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
    let coming = toCome.get(r.id) ?? { signedUp: 0, waiting: 0 };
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
      waiting: coming.waiting,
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
): Promise<RequirementProgressRow[]> {
  const all = await requirementsProgress(db, {
    requirementIds: [where.requirementId],
    termId: where.termId,
  });
  return all.get(where.requirementId) ?? [];
}

/**
 * Each requirement's progress rows in a term, by requirement id (see
 * requirementProgress), in a fixed number of queries however many
 * requirements and members. A requirement not set for the term has none.
 */
export async function requirementsProgress(
  db: Database,
  where: { requirementIds: readonly string[]; termId: string },
): Promise<Map<string, RequirementProgressRow[]>> {
  const result = new Map<string, RequirementProgressRow[]>();
  if (where.requirementIds.length === 0) return result;
  const [w, set, owedOf, given] = await Promise.all([
    termWindow(db, where.termId),
    listRequirements(db, where.termId),
    targetsOf(db, where.requirementIds, where.termId),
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
  const shown = set.filter((r) => where.requirementIds.includes(r.id));
  const percentages = shown.filter((r) => r.kind === "percentage");
  const recordsOf = await attendanceRecords(
    db,
    w,
    percentages.map((r) => r.id),
    [...new Set(percentages.flatMap((r) => [...owedOf.get(r.id)!.keys()]))],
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
      (standings.get(id) ?? []).filter(
        (s) => s.status === "behind" || s.status === "cant-meet",
      ).length,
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
  const [people, types, accounts] = await Promise.all([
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
    chapterTypes(db),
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
      behindOn: Object.values(progress).filter(
        (s) => s.status === "behind" || s.status === "cant-meet",
      ).length,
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
