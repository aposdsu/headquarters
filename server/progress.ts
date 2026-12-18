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
  events,
  eventSignUps,
  memberAccountTypes,
  members,
  terms,
} from "./db/schema.ts";
import { loadAccounts } from "./dues.ts";
import { countsTowardProgress } from "./events.ts";
import { memberNameColumns, toMemberName } from "./members/name.ts";
import { can, type Access } from "./permissions/check.ts";
import {
  chapterTypes,
  effectiveTarget,
  effectiveTargets,
  type EffectiveTarget,
  getRequirement,
  inChapter,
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

/** Where a member stands on one requirement: the figures every progress row shares. */
export type Standing = Pick<
  ProgressRow,
  "target" | "adjusted" | "term" | "year" | "allTime" | "neededByNow" | "status"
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
  const [allTerms, { timeZone }] = await Promise.all([
    db
      .select({ id: terms.id, startsOn: terms.startsOn, endsOn: terms.endsOn })
      .from(terms),
    getChapterSettings(db),
  ]);
  const term = allTerms.find((t) => t.id === termId);
  if (!term) return null;
  const upTo = allTerms.filter((t) => t.startsOn <= term.startsOn);
  const year = term.startsOn.slice(0, 4);
  const start = chapterDayStart(term.startsOn, timeZone);
  const end = chapterDayStart(term.endsOn, timeZone, 1);
  return {
    termId,
    start,
    end,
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

const NOTHING_OWED: EffectiveTarget = { amount: null, source: "none" };
const share = (r: Standing) => (r.target ? r.term / r.target : 1);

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
  const [w, all] = await Promise.all([
    termWindow(db, where.termId),
    listRequirements(db, where.termId),
  ]);
  // ponytail: percentage requirements are left out until percentage targets
  // are built; they count attendance, not credit.
  const shown = all.filter((r) => r.kind !== "percentage");
  if (!w || shown.length === 0) return [];

  const [owed, given, coming] = await Promise.all([
    Promise.all(
      shown.map((r) => effectiveTarget(db, r.id, where.termId, where.memberId)),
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
          countsTowardProgress,
          gte(events.startsAt, w.start),
          lt(events.startsAt, w.end),
          gt(events.endsAt, now()),
        ),
      )
      .groupBy(eventCredits.requirementId),
  ]);
  const signedUp = new Map(coming.map((c) => [c.requirementId, c.amount]));

  const rows = shown.flatMap((r, i): ProgressRow[] => {
    const s = standing(
      w,
      r.cap,
      owed[i]!,
      given.filter((c) => c.requirementId === r.id),
    );
    return s
      ? [
          {
            requirementId: r.id,
            name: r.name,
            color: r.color,
            kind: r.kind,
            ...s,
            signedUp: signedUp.get(r.id) ?? 0,
            blockHandCredit: r.blockHandCredit,
            cap: r.cap,
          },
        ]
      : [];
  });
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
  const [w, r, owed, given] = await Promise.all([
    termWindow(db, where.termId),
    getRequirement(db, where.requirementId, where.termId),
    effectiveTargets(db, where.requirementId, where.termId),
    db
      .select({
        memberId: credits.memberId,
        termId: credits.termId,
        amount: credits.amount,
        createdAt: credits.createdAt,
        source: credits.source,
      })
      .from(credits)
      .where(
        and(
          eq(credits.requirementId, where.requirementId),
          inChapter(db, credits.memberId),
        ),
      ),
  ]);
  if (!w || !r || r.kind === "percentage") return [];
  const inWindow = new Set(w.upTo);
  const byMember = new Map<string, Given[]>();
  for (const c of given) {
    if (!inWindow.has(c.termId)) continue;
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
  return rows.sort((a, b) => share(a) - share(b));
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
  // ponytail: percentage requirements are left out until percentage targets
  // are built, as in memberProgress.
  const requirements = (await listRequirements(db, termId)).filter(
    (r) => r.kind !== "percentage",
  );
  if (requirements.length === 0) return { requirements: [], members: [] };

  const standings = await Promise.all(
    requirements.map((r) =>
      requirementProgress(db, { requirementId: r.id, termId }),
    ),
  );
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
      behindOn: Object.values(progress).filter((s) => s.status === "behind")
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
