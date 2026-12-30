import { and, asc, desc, eq, isNull, lt } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { listAccountTypes } from "./account-types.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  grants,
  groups,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  roles,
  termStartChoices,
  termStarts,
  terms,
} from "./db/schema.ts";
import {
  loadMemberNames,
  memberName,
  memberNameColumns,
} from "./members/name.ts";
import { listRequirements, termTargets, type Kind } from "./requirements.ts";
import {
  decideGrants,
  decideHolders,
  inChapter,
  loadChoices,
  canCopy,
  isReviewed,
  startsTicked,
  whyAlone,
  type Because,
  type LeftAlone,
  type Named,
  type Term,
} from "./term-start.ts";
import { loadPositionNames } from "./position-names.ts";
import { termToCopy } from "./term-source.ts";
import { allIn } from "./in-turn.ts";

// What carries over to a term, for the page where officers review it before it
// starts and see it afterwards. Before, it's worked out by the same code that
// starts the term, so the page can't promise anything else. Afterwards, it's
// what was kept when the term started.

export type HolderRow =
  | {
      kind: "holder";
      memberId: string;
      name: string;
      carry: boolean;
      /** Their status in the new term, when it's why they start unticked. */
      status: string | null;
    }
  /** Officers have named these people for the new term. */
  | { kind: "named"; names: string[] }
  | { kind: "handed-over" };

export type PositionRow = { positionId: string; position: string } & HolderRow;

export type GrantRow = {
  grantId: string;
  role: string;
  holder: {
    kind: "group" | "position" | "account-type" | "member";
    name: string;
  };
  carry: boolean;
  /** They have it for the new term already, so there's nothing to choose. */
  already: boolean;
};

export type RequirementRow = {
  requirementId: string;
  name: string;
  unit: Kind;
  amounts: { accountType: string; amount: number }[];
  carry: boolean;
};

type Saved = { at: Date; by: string | null };

export type CarryOver = {
  term: Named & { startsOn: string };
  from: Named;
  /** The last time someone saved the choices, whichever term they were for. */
  saved: Saved | null;
  /** That, when it was for this one, or for another the page can name. */
  reviewed: Saved | null;
  /** The term they were saved for, when it would be carried over from another now. */
  reviewedFrom: string | null;
  /** Requirements that went ahead, when the term was made current early. */
  requirementsMoved: Saved | null;
  started: (Saved & { because: Because }) | null;
  groups: {
    id: string;
    name: string;
    isExecutiveBoard: boolean;
    rows: PositionRow[];
  }[];
  /** The chapter has an executive board, whether or not anyone is on it. */
  hasBoard: boolean;
  /** Positions with nobody last term and nobody named, so nothing to tick. */
  empty: string[];
  grants: GrantRow[];
  requirements: RequirementRow[];
  statuses: {
    types: { id: string; name: string; count: number }[];
    /** Set for the new term before it started, and kept. */
    alreadySet: { name: string; status: string }[];
    without: { id: string; name: string }[];
  };
};

export type TermReview =
  | { state: "none" }
  /** The term before it hasn't started, so there's nothing to list yet. */
  | { state: "another-first"; term: Named; first: Named & { startsOn: string } }
  | {
      state: "left-alone";
      term: Named & { startsOn: string };
      because: LeftAlone;
      begun: boolean;
    }
  | { state: "carries"; carryOver: CarryOver };

/**
 * What a term's page is about, or null when it has none: the chapter's first
 * term, one that was over before HQ did this, and one that began while it's
 * still only being tested.
 */
function pageFor(
  term: Term,
  start: Start | null,
  before: Term | undefined,
  today: string,
): ReviewRow["state"] | null {
  if (!before) return null;
  if (start?.carriedAt) return "started";
  if (start?.leftAloneBecause) {
    const wasOver =
      term.endsOn < today && start.leftAloneBecause === "under-way";
    return wasOver ? null : "left-alone";
  }
  return term.startsOn <= today && !start?.settledAt ? null : "waiting";
}

/** The term before this one hasn't started, so it's the next to carry over. */
const comesFirst = (
  before: { term: Term; start: Start | null },
  today: string,
) => before.term.startsOn > today && !before.start?.carriedAt;

export async function loadTermReview(
  db: Database,
  termId: string,
): Promise<TermReview> {
  const [found] = await db
    .select({ term: terms, start: termStarts })
    .from(terms)
    .leftJoin(termStarts, eq(termStarts.termId, terms.id))
    .where(eq(terms.id, termId));
  if (!found) return { state: "none" };
  const { term, start } = found;
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const [before] = await db
    .select({ term: terms, start: termStarts })
    .from(terms)
    .leftJoin(termStarts, eq(termStarts.termId, terms.id))
    .where(lt(terms.startsOn, term.startsOn))
    .orderBy(desc(terms.startsOn))
    .limit(1);
  const state = pageFor(term, start, before?.term, today);
  if (!state) return { state: "none" };
  if (state === "left-alone") {
    return {
      state,
      term,
      because: start!.leftAloneBecause!,
      begun: term.startsOn <= today,
    };
  }
  if (state === "started") {
    const [from] = await db
      .select({ id: terms.id, name: terms.name })
      .from(terms)
      .where(eq(terms.id, start!.fromTermId ?? before.term.id));
    return {
      state: "carries",
      carryOver: await carriedOver(db, term, from, start!),
    };
  }
  if (comesFirst(before, today)) {
    return { state: "another-first", term, first: before.term };
  }
  const from = await termToCopy(db);
  if (!canCopy(term.id, from)) {
    return {
      state: "left-alone",
      term,
      because: whyAlone(term.id, from)!,
      begun: term.startsOn <= today,
    };
  }
  return {
    state: "carries",
    carryOver: await willCarryOver(db, term, from, start),
  };
}

type Start = typeof termStarts.$inferSelect;

async function saves(db: Database, start: Start | null) {
  const names = await loadMemberNames(
    db,
    [
      start?.reviewedByMemberId,
      start?.requirementsCarriedByMemberId,
      start?.carriedByMemberId,
    ].flatMap((id) => id ?? []),
  );
  const saved = (at: Date | null | undefined, by: string | null | undefined) =>
    at ? { at, by: by ? (names.get(by)?.name ?? null) : null } : null;
  return {
    reviewed: saved(start?.reviewedAt, start?.reviewedByMemberId),
    moved: saved(
      start?.requirementsCarriedAt,
      start?.requirementsCarriedByMemberId,
    ),
    started: saved(start?.carriedAt, start?.carriedByMemberId),
  };
}

/** Everything the page lists for a term that hasn't started. */
async function willCarryOver(
  db: Database,
  term: Term,
  from: Named,
  start: Start | null,
): Promise<CarryOver> {
  const choices = await loadChoices(db, term.id);
  const [holders, given, { reviewed, moved }, layout, types, called] =
    await allIn(db, [
      async () => decideHolders(db, term, from, choices),
      async () => decideGrants(db, term, from, choices),
      async () => saves(db, start),
      async () => loadLayout(db, term.id),
      async () => listAccountTypes(db),
      async () => loadPositionNames(db, { deleted: false }),
    ]);
  const typeName = new Map(types.map((t) => [t.id, t.name]));
  const stillHeld = await db
    .selectDistinct({ positionId: positionHolders.positionId })
    .from(positionHolders)
    .innerJoin(members, eq(members.id, positionHolders.memberId))
    .where(
      and(
        eq(positionHolders.termId, from.id),
        eq(positionHolders.recordOnly, false),
        inChapter,
      ),
    );
  const heldBefore = new Set(stillHeld.map((h) => h.positionId));
  const empty: string[] = [];
  const grouped = layout.groups.map((group) => ({
    ...group,
    rows: layout.positions
      .filter((p) => p.groupId === group.id)
      .flatMap(({ id: positionId, name: position }): PositionRow[] => {
        const names = layout.named.get(positionId);
        if (names) return [{ positionId, position, kind: "named", names }];
        const carrying = holders.filter((h) => h.positionId === positionId);
        if (carrying.length) {
          return carrying.map((h) => ({
            positionId,
            position,
            kind: "holder",
            memberId: h.memberId,
            name: memberName(h.member),
            carry: h.carry,
            status: h.starts ? null : (typeName.get(h.status!) ?? null),
          }));
        }
        if (heldBefore.has(positionId)) {
          return [{ positionId, position, kind: "handed-over" }];
        }
        // Said in a sentence, away from its group.
        empty.push(called.get(positionId)!);
        return [];
      }),
  }));
  const counts = start !== null && isReviewed(start, from.id);
  const reviewedFrom =
    !counts && start?.reviewedFromTermId
      ? await termName(db, start.reviewedFromTermId)
      : null;
  return {
    term,
    from,
    saved: reviewed,
    reviewed: counts || reviewedFrom ? reviewed : null,
    reviewedFrom,
    requirementsMoved: moved,
    started: null,
    groups: grouped.filter((g) => g.rows.length),
    hasBoard: layout.groups.some((g) => g.isExecutiveBoard),
    empty,
    grants: given.map(({ grant, role, to, carry, already }) => ({
      grantId: grant.id,
      role,
      holder: { kind: holderKind(grant), name: to },
      carry,
      already,
    })),
    // Once they've moved, only what was decided then.
    requirements: await requirementRows(
      db,
      from.id,
      (id) =>
        choices({ requirementId: id }) ??
        (moved ? undefined : startsTicked.requirement()),
    ),
    statuses: await statusesGoingIn(db, term, from),
  };
}

async function termName(db: Database, id: string) {
  const [term] = await db
    .select({ name: terms.name })
    .from(terms)
    .where(eq(terms.id, id));
  return term?.name ?? null;
}

const holderKind = (grant: typeof grants.$inferSelect) =>
  grant.groupId
    ? "group"
    : grant.positionId
      ? "position"
      : grant.accountTypeId
        ? "account-type"
        : "member";

/** The groups and live positions in the chapter's order, and who's named in the term. */
async function loadLayout(db: Database, termId: string) {
  const [groupRows, positionRows, named] = await allIn(db, [
    async () =>
      db
        .select({
          id: groups.id,
          name: groups.name,
          isExecutiveBoard: groups.isExecutiveBoard,
        })
        .from(groups)
        .where(isNull(groups.deletedAt))
        .orderBy(desc(groups.isExecutiveBoard), asc(groups.name)),
    async () =>
      db
        .select({
          id: positions.id,
          name: positions.name,
          groupId: positions.groupId,
        })
        .from(positions)
        .where(isNull(positions.deletedAt))
        .orderBy(asc(positions.name)),
    async () =>
      db
        .select({
          positionId: positionHolders.positionId,
          member: memberNameColumns,
        })
        .from(positionHolders)
        .innerJoin(members, eq(members.id, positionHolders.memberId))
        .where(and(eq(positionHolders.termId, termId), inChapter))
        .orderBy(asc(members.lastName), asc(members.id)),
  ]);
  const byPosition = new Map<string, string[]>();
  for (const { positionId, member } of named) {
    const names = byPosition.get(positionId) ?? [];
    byPosition.set(positionId, [...names, memberName(member)]);
  }
  return { groups: groupRows, positions: positionRows, named: byPosition };
}

/** That term's requirements, with their amounts and whether each carries over. */
async function requirementRows(
  db: Database,
  termId: string,
  carries: (requirementId: string) => boolean | undefined,
): Promise<RequirementRow[]> {
  const [rows, amounts] = await allIn(db, [
    async () => listRequirements(db, termId),
    async () => termTargets(db, termId),
  ]);
  return rows.flatMap((r) => {
    const carry = carries(r.id);
    if (carry === undefined) return [];
    return {
      requirementId: r.id,
      name: r.name,
      unit: r.kind,
      amounts: amounts.get(r.id) ?? [],
      carry,
    };
  });
}

/** The status everyone in the chapter goes into the term with. */
async function statusesGoingIn(
  db: Database,
  term: Named,
  from: Named,
): Promise<CarryOver["statuses"]> {
  const set = alias(memberAccountTypes, "already_set");
  const had = alias(memberAccountTypes, "had_before");
  const [everyone, types] = await allIn(db, [
    async () =>
      db
        .select({
          ...memberNameColumns,
          set: set.accountTypeId,
          had: had.accountTypeId,
        })
        .from(members)
        .leftJoin(
          set,
          and(eq(set.memberId, members.id), eq(set.termId, term.id)),
        )
        .leftJoin(
          had,
          and(eq(had.memberId, members.id), eq(had.termId, from.id)),
        )
        .where(inChapter)
        .orderBy(asc(members.lastName), asc(members.id)),
    async () => listAccountTypes(db),
  ]);
  const going = everyone.map((m) => ({
    id: m.id,
    name: memberName(m),
    set: types.find((t) => t.id === m.set),
    type: types.find((t) => t.id === (m.set ?? m.had)),
  }));
  return {
    types: types.flatMap((t) => {
      const count = going.filter((m) => m.type === t).length;
      return count ? [{ id: t.id, name: t.name, count }] : [];
    }),
    alreadySet: going.flatMap((m) =>
      m.set ? [{ name: m.name, status: m.set.name }] : [],
    ),
    without: going.filter((m) => !m.type).map(({ id, name }) => ({ id, name })),
  };
}

/** What was kept when the term started: carried, and left out. */
async function carriedOver(
  db: Database,
  term: Term,
  from: Named,
  start: Start,
): Promise<CarryOver> {
  const [
    holders,
    given,
    kept,
    { reviewed, moved, started },
    layout,
    now,
    called,
  ] = await allIn(db, [
    async () =>
      db
        .select({
          positionId: positions.id,
          position: positions.name,
          groupId: positions.groupId,
          member: memberNameColumns,
          carry: termStartChoices.carry,
        })
        .from(termStartChoices)
        .innerJoin(positions, eq(positions.id, termStartChoices.positionId))
        .innerJoin(members, eq(members.id, termStartChoices.memberId))
        .where(eq(termStartChoices.termId, term.id))
        .orderBy(asc(positions.name), asc(members.lastName), asc(members.id)),
    async () =>
      db
        .select({
          grant: grants,
          role: roles.name,
          group: groups.name,
          positionId: positions.id,
          accountType: accountTypes.name,
          member: memberNameColumns,
          carry: termStartChoices.carry,
        })
        .from(termStartChoices)
        .innerJoin(grants, eq(grants.id, termStartChoices.grantId))
        .innerJoin(roles, eq(roles.id, grants.roleId))
        .leftJoin(groups, eq(groups.id, grants.groupId))
        .leftJoin(positions, eq(positions.id, grants.positionId))
        .leftJoin(accountTypes, eq(accountTypes.id, grants.accountTypeId))
        .leftJoin(members, eq(members.id, grants.memberId))
        .where(eq(termStartChoices.termId, term.id))
        .orderBy(asc(roles.name), asc(grants.id)),
    async () => loadChoices(db, term.id),
    async () => saves(db, start),
    async () => loadLayout(db, term.id),
    async () => statusesGoingIn(db, term, term),
    async () => loadPositionNames(db),
  ]);
  return {
    term,
    from,
    saved: reviewed,
    reviewed: isReviewed(start, start.fromTermId) ? reviewed : null,
    reviewedFrom: null,
    requirementsMoved: moved,
    started: { ...started!, because: start.carriedBecause! },
    groups: layout.groups.flatMap((group) => {
      const rows = holders
        .filter((h) => h.groupId === group.id)
        .map((h) => ({
          positionId: h.positionId,
          position: h.position,
          kind: "holder" as const,
          memberId: h.member.id,
          name: memberName(h.member),
          carry: h.carry,
          status: null,
        }));
      return rows.length ? [{ ...group, rows }] : [];
    }),
    hasBoard: layout.groups.some((g) => g.isExecutiveBoard),
    empty: [],
    grants: given.map((g) => ({
      grantId: g.grant.id,
      role: g.role,
      holder: {
        kind: holderKind(g.grant),
        name:
          g.group ??
          called.get(g.positionId ?? "") ??
          g.accountType ??
          (g.member ? memberName(g.member) : ""),
      },
      carry: g.carry,
      already: false,
    })),
    requirements: await requirementRows(db, from.id, (id) =>
      kept({ requirementId: id }),
    ),
    statuses: {
      ...now,
      types: start.statusesAtStart ?? now.types,
      alreadySet: [],
    },
  };
}

export type ReviewRow = {
  /** The term it carries over from. */
  from: string;
  state: "waiting" | "started" | "left-alone";
  /** Settled for HQ to start, not only reviewed by someone testing this. */
  settled: boolean;
  /** It has begun, or HQ has started it. */
  past: boolean;
  reviewed: Saved | null;
  startedAt: Date | null;
};

/** Which terms have a page about what carries over, and how each stands, by id. */
export async function loadReviewRows(
  db: Database,
): Promise<Map<string, ReviewRow>> {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const all = await db
    .select({ term: terms, start: termStarts })
    .from(terms)
    .leftJoin(termStarts, eq(termStarts.termId, terms.id))
    .orderBy(asc(terms.startsOn));
  const names = await loadMemberNames(
    db,
    all.flatMap(({ start }) => start?.reviewedByMemberId ?? []),
  );
  const copied = await termToCopy(db);
  const rows = new Map<string, ReviewRow>();
  for (const [i, { term, start }] of all.entries()) {
    let state = pageFor(term, start, all[i - 1]?.term, today);
    if (!state) continue;
    const before = all[i - 1]!;
    let from: Named | undefined;
    if (state !== "waiting") {
      from = all.find((t) => t.term.id === start?.fromTermId)?.term;
    } else if (!comesFirst(before, today)) {
      if (canCopy(term.id, copied)) from = copied;
      else state = "left-alone";
    }
    const by = start?.reviewedByMemberId;
    const counts = start && isReviewed(start, (from ?? before.term).id);
    rows.set(term.id, {
      from: (from ?? before.term).name,
      state,
      settled: !!start?.settledAt,
      past: term.startsOn <= today || state === "started",
      reviewed:
        counts && start.reviewedAt
          ? {
              at: start.reviewedAt,
              by: by ? (names.get(by)?.name ?? null) : null,
            }
          : null,
      startedAt: start?.carriedAt ?? null,
    });
  }
  return rows;
}
