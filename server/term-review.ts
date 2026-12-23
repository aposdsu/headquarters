import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
} from "drizzle-orm";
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
  requirements,
  requirementTargets,
  requirementTerms,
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
import type { Kind } from "./requirements.ts";
import {
  decideGrants,
  decideHolders,
  inChapter,
  loadChoices,
  startsTicked,
  type Because,
  type LeftAlone,
  type Named,
  type Term,
} from "./term-start.ts";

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
};

export type RequirementRow = {
  requirementId: string;
  name: string;
  unit: Kind;
  amounts: { type: string; amount: number }[];
  carry: boolean;
};

type Saved = { at: Date; by: string | null };

export type CarryOver = {
  term: Named & { startsOn: string };
  from: Named;
  /** The last time someone saved the choices. */
  reviewed: Saved | null;
  /** Requirements that went ahead, when the term was made current early. */
  requirementsMoved: Saved | null;
  started: (Saved & { because: Because }) | null;
  groups: {
    id: string;
    name: string;
    isExecutiveBoard: boolean;
    rows: PositionRow[];
  }[];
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
  const begun = term.startsOn <= today;
  if (start?.leftAloneBecause) {
    // One that was over before HQ did this, or the chapter's first, has no page.
    if (term.endsOn < today && start.leftAloneBecause === "under-way") {
      return { state: "none" };
    }
    if (start.leftAloneBecause === "first") return { state: "none" };
    return {
      state: "left-alone",
      term,
      because: start.leftAloneBecause,
      begun,
    };
  }
  if (start?.carriedAt) {
    if (!start.fromTermId) return { state: "none" };
    const [from] = await db
      .select({ id: terms.id, name: terms.name })
      .from(terms)
      .where(eq(terms.id, start.fromTermId));
    return {
      state: "carries",
      carryOver: await carriedOver(db, term, from, start),
    };
  }
  // With no record, only someone testing the feature gets here: it isn't on
  // for everyone, so nothing is settled about a term that has begun.
  if (begun && !start?.settledAt) return { state: "none" };
  const [before] = await db
    .select({ term: terms, start: termStarts })
    .from(terms)
    .leftJoin(termStarts, eq(termStarts.termId, terms.id))
    .where(lt(terms.startsOn, term.startsOn))
    .orderBy(desc(terms.startsOn))
    .limit(1);
  if (!before) return { state: "none" };
  if (before.term.startsOn > today && !before.start?.carriedAt) {
    return { state: "another-first", term, first: before.term };
  }
  return {
    state: "carries",
    carryOver: await willCarryOver(db, term, before.term, start),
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
  from: Term,
  start: Start | null,
): Promise<CarryOver> {
  const choices = await loadChoices(db, term.id);
  const [holders, given, had, { reviewed, moved }, layout, types] =
    await Promise.all([
      decideHolders(db, term, from, choices),
      decideGrants(db, from, choices),
      db
        .select({ id: requirementTerms.requirementId })
        .from(requirementTerms)
        .where(eq(requirementTerms.termId, from.id)),
      saves(db, start),
      loadLayout(db, term.id),
      listAccountTypes(db),
    ]);
  const typeName = new Map(types.map((t) => [t.id, t.name]));
  const stillHeld = await db
    .selectDistinct({ positionId: positionHolders.positionId })
    .from(positionHolders)
    .innerJoin(members, eq(members.id, positionHolders.memberId))
    .where(and(eq(positionHolders.termId, from.id), inChapter));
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
        empty.push(position);
        return [];
      }),
  }));
  return {
    term,
    from,
    reviewed,
    requirementsMoved: moved,
    started: null,
    groups: grouped.filter((g) => g.rows.length),
    empty,
    grants: given.map(({ grant, role, to, carry }) => ({
      grantId: grant.id,
      role,
      holder: { kind: holderKind(grant), name: to },
      carry,
    })),
    requirements: await requirementRows(
      db,
      from.id,
      had.map(({ id }) => ({
        id,
        carry: choices({ requirementId: id }) ?? startsTicked.requirement(),
      })),
    ),
    statuses: await statusesGoingIn(db, term, from),
  };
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
  const [groupRows, positionRows, named] = await Promise.all([
    db
      .select({
        id: groups.id,
        name: groups.name,
        isExecutiveBoard: groups.isExecutiveBoard,
      })
      .from(groups)
      .where(isNull(groups.deletedAt))
      .orderBy(desc(groups.isExecutiveBoard), asc(groups.name)),
    db
      .select({
        id: positions.id,
        name: positions.name,
        groupId: positions.groupId,
      })
      .from(positions)
      .where(isNull(positions.deletedAt))
      .orderBy(asc(positions.name)),
    db
      .select({
        positionId: positionHolders.positionId,
        member: memberNameColumns,
      })
      .from(positionHolders)
      .innerJoin(members, eq(members.id, positionHolders.memberId))
      .where(eq(positionHolders.termId, termId))
      .orderBy(asc(members.lastName), asc(members.id)),
  ]);
  const byPosition = new Map<string, string[]>();
  for (const { positionId, member } of named) {
    const names = byPosition.get(positionId) ?? [];
    byPosition.set(positionId, [...names, memberName(member)]);
  }
  return { groups: groupRows, positions: positionRows, named: byPosition };
}

async function requirementRows(
  db: Database,
  termId: string,
  wanted: { id: string; carry: boolean }[],
): Promise<RequirementRow[]> {
  const ids = wanted.map((w) => w.id);
  if (!ids.length) return [];
  const [rows, amounts] = await Promise.all([
    db
      .select({
        id: requirements.id,
        name: requirements.name,
        kind: requirements.kind,
      })
      .from(requirements)
      .where(inArray(requirements.id, ids))
      .orderBy(asc(requirements.createdAt), asc(requirements.id)),
    db
      .select({
        requirementId: requirementTargets.requirementId,
        type: accountTypes.name,
        amount: requirementTargets.amount,
      })
      .from(requirementTargets)
      .innerJoin(
        accountTypes,
        eq(accountTypes.id, requirementTargets.accountTypeId),
      )
      .where(
        and(
          eq(requirementTargets.termId, termId),
          inArray(requirementTargets.requirementId, ids),
          isNull(accountTypes.deletedAt),
        ),
      )
      .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name)),
  ]);
  return rows.map((r) => ({
    requirementId: r.id,
    name: r.name,
    unit: r.kind as Kind,
    amounts: amounts
      .filter((a) => a.requirementId === r.id)
      .map(({ type, amount }) => ({ type, amount })),
    carry: wanted.find((w) => w.id === r.id)!.carry,
  }));
}

/** The status everyone in the chapter goes into the term with. */
async function statusesGoingIn(
  db: Database,
  term: Named,
  from: Named,
): Promise<CarryOver["statuses"]> {
  const set = alias(memberAccountTypes, "already_set");
  const had = alias(memberAccountTypes, "had_before");
  const [everyone, types] = await Promise.all([
    db
      .select({
        ...memberNameColumns,
        set: set.accountTypeId,
        had: had.accountTypeId,
      })
      .from(members)
      .leftJoin(set, and(eq(set.memberId, members.id), eq(set.termId, term.id)))
      .leftJoin(had, and(eq(had.memberId, members.id), eq(had.termId, from.id)))
      .where(inChapter)
      .orderBy(asc(members.lastName), asc(members.id)),
    listAccountTypes(db),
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
  const [holders, given, wanted, { reviewed, moved, started }, layout, now] =
    await Promise.all([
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
      db
        .select({
          grant: grants,
          role: roles.name,
          group: groups.name,
          position: positions.name,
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
      db
        .select({
          id: termStartChoices.requirementId,
          carry: termStartChoices.carry,
        })
        .from(termStartChoices)
        .where(
          and(
            eq(termStartChoices.termId, term.id),
            isNotNull(termStartChoices.requirementId),
          ),
        ),
      saves(db, start),
      loadLayout(db, term.id),
      statusesGoingIn(db, term, term),
    ]);
  return {
    term,
    from,
    reviewed,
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
    empty: [],
    grants: given.map((g) => ({
      grantId: g.grant.id,
      role: g.role,
      holder: {
        kind: holderKind(g.grant),
        name:
          g.group ??
          g.position ??
          g.accountType ??
          (g.member ? memberName(g.member) : ""),
      },
      carry: g.carry,
    })),
    requirements: await requirementRows(
      db,
      from.id,
      wanted.map((w) => ({ id: w.id!, carry: w.carry })),
    ),
    statuses: { ...now, alreadySet: [] },
  };
}
