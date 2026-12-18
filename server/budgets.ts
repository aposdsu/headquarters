import { and, asc, desc, eq, isNotNull, sql } from "drizzle-orm";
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
import { can, type Access } from "./permissions/check.ts";
import { chairRoleId, TREASURER_ROW } from "./setup.ts";
import { termForToday } from "./terms.ts";

// Budgets: what a group or a position may spend in a term, and who sees each
// one. What's spent is the ledger's "out" entries against it. Changes go
// through server/actions/budgets.ts. Amounts are whole cents.

/**
 * Whether this member sees every budget, whatever each one's "Who can see
 * this" says: anyone with "Manage the ledger", and whoever holds the position
 * the chapter picked as Treasurer in the current term.
 */
export async function seesEveryBudget(
  db: Database,
  access: Access,
): Promise<boolean> {
  if (can(access, "manage-the-ledger")) return true;
  const term = await termForToday(db);
  if (!term) return false;
  const [held] = await db
    .select({ id: positionHolders.positionId })
    .from(positionHolders)
    .innerJoin(
      chapterSettings,
      and(
        eq(chapterSettings.name, TREASURER_ROW),
        sql`${chapterSettings.value} = ${positionHolders.positionId}::text`,
      ),
    )
    .where(
      and(
        eq(positionHolders.termId, term.id),
        eq(positionHolders.memberId, access.memberId),
      ),
    )
    .limit(1);
  return Boolean(held);
}

export type BudgetSummary = {
  id: string;
  termId: string;
  /** The group's or position's name now. */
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
  return found.map((b) => ({
    ...b,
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
  const [held, chairs, people] = await Promise.all([
    db
      .select({
        termId: positionHolders.termId,
        positionId: positionHolders.positionId,
        groupId: positions.groupId,
        executive: groups.isExecutiveBoard,
      })
      .from(positionHolders)
      .innerJoin(positions, eq(positions.id, positionHolders.positionId))
      .innerJoin(groups, eq(groups.id, positions.groupId))
      .where(eq(positionHolders.memberId, memberId)),
    chairRole
      ? db
          .select({ termId: grants.termId, positionId: grants.positionId })
          .from(grants)
          .where(
            and(eq(grants.roleId, chairRole), isNotNull(grants.positionId)),
          )
      : [],
    db.select().from(budgetAudiences),
  ]);
  const chairKeys = new Set(chairs.map((c) => `${c.termId}:${c.positionId}`));
  return list.filter((b) => {
    // Who counts is whoever holds positions in the budget's own term.
    const mine = held.filter((h) => h.termId === b.termId);
    const holder =
      b.holdersCanSee &&
      mine.some((h) =>
        b.positionId
          ? h.positionId === b.positionId
          : h.groupId === b.groupId &&
            chairKeys.has(`${b.termId}:${h.positionId}`),
      );
    return (
      holder ||
      (b.execBoardCanSee && mine.some((h) => h.executive)) ||
      people.some(
        (p) =>
          p.budgetId === b.id &&
          (p.memberId === memberId ||
            mine.some((h) => h.groupId === p.groupId)),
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
  const [[term], people, entries] = await Promise.all([
    db
      .select({ id: terms.id, name: terms.name })
      .from(terms)
      .where(eq(terms.id, found.termId)),
    db.select().from(budgetAudiences).where(eq(budgetAudiences.budgetId, id)),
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
