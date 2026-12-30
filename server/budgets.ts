import { groupIn, groupsLed, groupsOf } from "./group-members.ts";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  sql,
  type SQL,
} from "drizzle-orm";
import type { Database } from "./db/index.ts";
import {
  budgetAudiences,
  budgets,
  chapterSettings,
  grants,
  groups,
  ledgerEntries,
  positionHolders,
  positions,
  terms,
} from "./db/schema.ts";
import { loadMemberNames } from "./members/name.ts";
import { can, holdsOn, loadAccess, type Access } from "./permissions/check.ts";
import { loadPositionNames } from "./position-names.ts";
import { chairRoleId, PRESIDENT_ROW, TREASURER_ROW } from "./setup.ts";
import { dayThatCounts } from "./terms.ts";
import { allIn, mapIn } from "./in-turn.ts";

// Budgets: what a group or a position may spend in a term, and who sees each
// one. What's spent is the ledger's "out" entries against it. Changes go
// through server/actions/budgets.ts. Amounts are whole cents.

/** The positions whose holders see every budget, as the chapter picked them. */
export type EveryBudgetPositions = {
  treasurerPositionId: string | null;
  presidentPositionId: string | null;
};

async function chosenPositions(db: Database): Promise<EveryBudgetPositions> {
  const found = await db
    .select()
    .from(chapterSettings)
    .where(inArray(chapterSettings.name, [TREASURER_ROW, PRESIDENT_ROW]));
  const value = (name: string) =>
    found.find((r) => r.name === name)?.value ?? null;
  return {
    treasurerPositionId: value(TREASURER_ROW),
    presidentPositionId: value(PRESIDENT_ROW),
  };
}

/** Who holds any of these positions now: between terms nobody does. */
async function holdersNow(
  db: Database,
  positionIds: (string | null)[],
): Promise<Set<string>> {
  const ids = positionIds.filter((id): id is string => id !== null);
  const now = ids.length ? await dayThatCounts(db) : null;
  if (!now || now.day !== now.today) return new Set();
  const held = await db
    .select({ memberId: positionHolders.memberId })
    .from(positionHolders)
    .innerJoin(positions, eq(positions.id, positionHolders.positionId))
    .innerJoin(terms, eq(terms.id, positionHolders.termId))
    .where(
      and(
        holdsOn(db, now.day),
        inArray(positionHolders.positionId, ids),
        isNull(positions.deletedAt),
      ),
    );
  return new Set(held.map((h) => h.memberId));
}

/** Whether this member holds the chapter's President position now. */
export async function isPresident(
  db: Database,
  memberId: string,
): Promise<boolean> {
  const { presidentPositionId } = await chosenPositions(db);
  return (await holdersNow(db, [presidentPositionId])).has(memberId);
}

/**
 * Whether this member sees every budget, whatever each one's "Who can see
 * this" says: anyone with "Manage the ledger", and whoever holds the position
 * the chapter picked as Treasurer or President, while they hold it.
 */
export async function seesEveryBudget(
  db: Database,
  access: Access,
): Promise<boolean> {
  if (can(access, "manage-the-ledger")) return true;
  const chosen = await chosenPositions(db);
  const holders = await holdersNow(db, [
    chosen.treasurerPositionId,
    chosen.presidentPositionId,
  ]);
  return holders.has(access.memberId);
}

export type AccessChange = { memberId: string; name: string };

/**
 * Who would stop, and who would start, seeing every budget this term if these
 * were the chosen positions. "Manage the ledger" doesn't come from either
 * choice, so whoever has it is never listed.
 */
export async function budgetAccessChanges(
  db: Database,
  next: EveryBudgetPositions,
): Promise<{ lose: AccessChange[]; gain: AccessChange[] }> {
  const current = await chosenPositions(db);
  const [before, after] = await mapIn(db, [current, next], (p) =>
    holdersNow(db, [p.treasurerPositionId, p.presidentPositionId]),
  );
  const changed = async (from: Set<string>, to: Set<string>) => {
    const ids: string[] = [];
    for (const id of from) {
      if (to.has(id)) continue;
      if (!can(await loadAccess(db, id), "manage-the-ledger")) ids.push(id);
    }
    const names = await loadMemberNames(db, ids);
    return ids
      .map((memberId) => ({ memberId, name: names.get(memberId)?.name ?? "" }))
      .sort((a, b) => a.name.localeCompare(b.name));
  };
  return {
    lose: await changed(before, after),
    gain: await changed(after, before),
  };
}

export type BudgetSummary = {
  id: string;
  termId: string;
  /** The group's or position's name now, as `loadPositionNames` has it. */
  name: string;
  kind: "group" | "position";
  groupId: string | null;
  positionId: string | null;
  cents: number;
  spentCents: number;
  /** 0 when over. */
  leftCents: number;
  /** 0 when not over. */
  overCents: number;
};

export type BudgetAudience = {
  holdersCanSee: boolean;
  execBoardCanSee: boolean;
  groupIds: string[];
  memberIds: string[];
};

type Row = BudgetSummary & {
  holdersCanSee: boolean;
  execBoardCanSee: boolean;
};

async function rows(
  db: Database,
  where: ReturnType<typeof eq> | undefined,
): Promise<Row[]> {
  const found = await db
    .select({
      id: budgets.id,
      termId: budgets.termId,
      groupId: budgets.groupId,
      positionId: budgets.positionId,
      name: sql<string>`coalesce(${groups.name}, ${positions.name}, ${budgets.name})`,
      cents: budgets.cents,
      holdersCanSee: budgets.holdersCanSee,
      execBoardCanSee: budgets.execBoardCanSee,
      spentCents: sql<number>`(select coalesce(sum(${ledgerEntries.cents}), 0)::int from ${ledgerEntries} where ${ledgerEntries.budgetId} = ${budgets.id} and ${ledgerEntries.direction} = 'out')`,
    })
    .from(budgets)
    .leftJoin(groups, eq(groups.id, budgets.groupId))
    .leftJoin(positions, eq(positions.id, budgets.positionId))
    .where(where)
    .orderBy(asc(sql`coalesce(${groups.name}, ${positions.name})`));
  const called = found.some((b) => b.positionId)
    ? await loadPositionNames(db)
    : null;
  return found.map((b) => ({
    ...b,
    name: called?.get(b.positionId ?? "") ?? b.name,
    kind: b.groupId ? "group" : "position",
    leftCents: Math.max(0, b.cents - b.spentCents),
    overCents: Math.max(0, b.spentCents - b.cents),
  }));
}

/** The budgets among these whose "Who can see this" reaches this member. */
async function reached(
  db: Database,
  memberId: string,
  list: Row[],
): Promise<Row[]> {
  if (list.length === 0) return list;
  const chairRole = await chairRoleId(db);
  const now = await dayThatCounts(db);
  const holding = (asOf: "now" | "term", when?: SQL) => {
    // A position that has moved since counts in the group it was in then.
    const group = asOf === "term" ? groupIn(terms.id) : positions.groupId;
    return db
      .select({
        termId: positionHolders.termId,
        positionId: positionHolders.positionId,
        groupId: sql<string>`${group}`,
        executive: groups.isExecutiveBoard,
        // The groups they're in: the position's own and those it leads.
        groupIds: groupsOf(asOf),
        led: groupsLed(asOf),
      })
      .from(positionHolders)
      .innerJoin(positions, eq(positions.id, positionHolders.positionId))
      .innerJoin(terms, eq(terms.id, positionHolders.termId))
      .innerJoin(groups, sql`${groups.id} = ${group}`)
      .where(
        and(
          eq(positionHolders.memberId, memberId),
          eq(positionHolders.recordOnly, false),
          when,
        ),
      );
  };
  const [inTerms, holdingNow, chairs, people] = await allIn(db, [
    async () =>
      holding("term", now ? ne(positionHolders.termId, now.termId) : undefined),
    async () => (now ? holding("now", holdsOn(db, now.day)) : []),
    async () =>
      chairRole
        ? db
            .select({ termId: grants.termId, positionId: grants.positionId })
            .from(grants)
            .where(
              and(eq(grants.roleId, chairRole), isNotNull(grants.positionId)),
            )
        : [],
    async () => db.select().from(budgetAudiences),
  ]);
  const chairKeys = new Set(chairs.map((c) => `${c.termId}:${c.positionId}`));
  const held = [
    ...inTerms,
    ...holdingNow.map((h) => ({ ...h, termId: now!.termId })),
  ];
  return list.filter((b) => {
    // Who counts is whoever holds positions in the budget's own term: for the
    // current one, whoever has them now, so one handed over early has moved.
    const mine = held.filter((h) => h.termId === b.termId);
    const holder =
      b.holdersCanSee &&
      mine.some((h) =>
        b.positionId
          ? h.positionId === b.positionId
          : // Whoever leads the committee is its chair, and so is whoever
            // holds a chair position in it.
            h.led.includes(b.groupId!) ||
            (h.groupId === b.groupId &&
              chairKeys.has(`${b.termId}:${h.positionId}`)),
      );
    return (
      holder ||
      (b.execBoardCanSee && mine.some((h) => h.executive)) ||
      people.some(
        (p) =>
          p.budgetId === b.id &&
          (p.memberId === memberId ||
            mine.some((h) => h.groupIds.includes(p.groupId!))),
      )
    );
  });
}

const summary = (b: Row): BudgetSummary => ({
  id: b.id,
  termId: b.termId,
  name: b.name,
  kind: b.kind,
  groupId: b.groupId,
  positionId: b.positionId,
  cents: b.cents,
  spentCents: b.spentCents,
  leftCents: b.leftCents,
  overCents: b.overCents,
});

/** The term's budgets this member may see, by name. */
export async function listBudgets(
  db: Database,
  access: Access,
  termId: string,
): Promise<BudgetSummary[]> {
  const all = await rows(db, eq(budgets.termId, termId));
  const seen = (await seesEveryBudget(db, access))
    ? all
    : await reached(db, access.memberId, all);
  return seen.map(summary);
}

/** Whether there's any budget, in any term, this member may see. */
export async function seesAnyBudget(
  db: Database,
  access: Access,
): Promise<boolean> {
  const all = await rows(db, undefined);
  if (all.length === 0) return false;
  if (await seesEveryBudget(db, access)) return true;
  return (await reached(db, access.memberId, all)).length > 0;
}

export type BudgetDetail = BudgetSummary &
  BudgetAudience & {
    term: { id: string; name: string };
    /** The spending against it, newest first. */
    entries: {
      id: string;
      amountCents: number;
      date: string;
      category: string;
      note: string;
    }[];
  };

/** One budget, or null when it doesn't exist or this member may not see it. */
export async function getBudget(
  db: Database,
  access: Access,
  id: string,
): Promise<BudgetDetail | null> {
  const [found] = await rows(db, eq(budgets.id, id));
  if (!found) return null;
  if (
    !(await seesEveryBudget(db, access)) &&
    (await reached(db, access.memberId, [found])).length === 0
  ) {
    return null;
  }
  const [[term], people, entries] = await allIn(db, [
    async () =>
      db
        .select({ id: terms.id, name: terms.name })
        .from(terms)
        .where(eq(terms.id, found.termId)),
    async () =>
      db.select().from(budgetAudiences).where(eq(budgetAudiences.budgetId, id)),
    async () =>
      db
        .select({
          id: ledgerEntries.id,
          amountCents: ledgerEntries.cents,
          date: ledgerEntries.enteredOn,
          category: ledgerEntries.category,
          note: ledgerEntries.note,
        })
        .from(ledgerEntries)
        .where(eq(ledgerEntries.budgetId, id))
        .orderBy(desc(ledgerEntries.enteredOn), desc(ledgerEntries.recordedAt)),
  ]);
  return {
    ...summary(found),
    holdersCanSee: found.holdersCanSee,
    execBoardCanSee: found.execBoardCanSee,
    groupIds: people.flatMap((p) => p.groupId ?? []),
    memberIds: people.flatMap((p) => p.memberId ?? []),
    term: term!,
    entries,
  };
}

/** Which group or position each term's budgets are for, so a second one isn't offered. */
export async function budgetHolders(db: Database) {
  return db
    .select({
      id: budgets.id,
      termId: budgets.termId,
      groupId: budgets.groupId,
      positionId: budgets.positionId,
    })
    .from(budgets);
}
