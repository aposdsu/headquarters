import { and, asc, desc, eq, gte, lte, sql, type SQL } from "drizzle-orm";
import type { LedgerSort } from "../lib/ledger-sort.ts";
import type { Database } from "./db/index.ts";
import {
  budgets,
  groups,
  ledgerEntries,
  positions,
  terms,
} from "./db/schema.ts";
import { loadPositionNames } from "./position-names.ts";
import { termForToday } from "./terms.ts";
import { allIn } from "./in-turn.ts";

// The ledger: money in and out, recorded by hand. Changes go through
// server/actions/ledger.ts. Amounts are whole cents.

/** The categories HQ starts with, in this order. */
export const STARTING_CATEGORIES = [
  "Dues",
  "Fundraising",
  "Events",
  "Food",
  "Supplies",
  "Travel",
  "National fees",
  "Other",
] as const;

export type LedgerEntry = {
  id: string;
  direction: "in" | "out";
  amountCents: number;
  /** "YYYY-MM-DD". */
  date: string;
  category: string;
  note: string;
  recordedById: string | null;
  budgetId: string | null;
  /** The group's or position's name, for an entry against a budget. */
  budgetName: string | null;
};

export type LedgerFilters = {
  /** "YYYY-MM-DD", both ends included; left out, the current term's dates. */
  from?: string;
  to?: string;
  /** A category's name; left out, every category. */
  category?: string;
};

export type Ledger = {
  entries: LedgerEntry[];
  /** Over every entry the filters match, not just the page. */
  count: number;
  inCents: number;
  outCents: number;
  netCents: number;
  /** The dates the filters came to. */
  from: string | null;
  to: string | null;
};

/** The current term's first and last day, or nulls while the chapter has none. */
export async function currentTermDates(
  db: Database,
): Promise<{ from: string | null; to: string | null }> {
  const term = await termForToday(db);
  if (!term) return { from: null, to: null };
  const [dates] = await db
    .select({ from: terms.startsOn, to: terms.endsOn })
    .from(terms)
    .where(eq(terms.id, term.id));
  return dates ?? { from: null, to: null };
}

/** The order asked for, always the same one, so pages never repeat or skip an entry. */
function ordered(sort: LedgerSort): SQL[] {
  const { cents, direction, enteredOn, recordedAt, id } = ledgerEntries;
  const newest = [desc(enteredOn), desc(recordedAt), desc(id)];
  const signed = sql`case when ${direction} = 'out' then -${cents} else ${cents} end`;
  switch (sort) {
    case "date":
      return newest;
    case "date-up":
      return [asc(enteredOn), asc(recordedAt), asc(id)];
    case "amount":
      return [desc(signed), ...newest];
    case "amount-up":
      return [asc(signed), ...newest];
    case "in":
      return [desc(eq(direction, "in")), desc(cents), ...newest];
    case "in-up":
      return [desc(eq(direction, "in")), asc(cents), ...newest];
    case "out":
      return [desc(eq(direction, "out")), desc(cents), ...newest];
    case "out-up":
      return [desc(eq(direction, "out")), asc(cents), ...newest];
  }
}

/** The entries the filters match, newest first unless asked otherwise, and their totals. */
export async function listLedger(
  db: Database,
  filters: LedgerFilters & {
    sort?: LedgerSort;
    limit?: number;
    offset?: number;
  } = {},
): Promise<Ledger> {
  const term = filters.from && filters.to ? null : await currentTermDates(db);
  const from = filters.from ?? term?.from ?? null;
  const to = filters.to ?? term?.to ?? null;
  const where = and(
    from ? gte(ledgerEntries.enteredOn, from) : undefined,
    to ? lte(ledgerEntries.enteredOn, to) : undefined,
    filters.category ? eq(ledgerEntries.category, filters.category) : undefined,
  );
  const [rows, [totals]] = await allIn(db, [
    async () =>
      db
        .select({
          id: ledgerEntries.id,
          direction: ledgerEntries.direction,
          amountCents: ledgerEntries.cents,
          date: ledgerEntries.enteredOn,
          category: ledgerEntries.category,
          note: ledgerEntries.note,
          recordedById: ledgerEntries.recordedByMemberId,
          budgetId: ledgerEntries.budgetId,
          positionId: budgets.positionId,
          budgetName: sql<
            string | null
          >`coalesce(${groups.name}, ${positions.name}, ${budgets.name})`,
        })
        .from(ledgerEntries)
        .leftJoin(budgets, eq(budgets.id, ledgerEntries.budgetId))
        .leftJoin(groups, eq(groups.id, budgets.groupId))
        .leftJoin(positions, eq(positions.id, budgets.positionId))
        .where(where)
        .orderBy(...ordered(filters.sort ?? "date"))
        .limit(filters.limit ?? Number.MAX_SAFE_INTEGER)
        .offset(filters.offset ?? 0),
    async () =>
      db
        .select({
          count: sql<number>`count(*)::int`,
          inCents: sql<number>`coalesce(sum(${ledgerEntries.cents}) filter (where ${ledgerEntries.direction} = 'in'), 0)::int`,
          outCents: sql<number>`coalesce(sum(${ledgerEntries.cents}) filter (where ${ledgerEntries.direction} = 'out'), 0)::int`,
        })
        .from(ledgerEntries)
        .where(where),
  ]);
  const called = rows.some((r) => r.positionId)
    ? await loadPositionNames(db)
    : null;
  const t = totals ?? { count: 0, inCents: 0, outCents: 0 };
  return {
    entries: rows.map(({ positionId, ...r }) => ({
      ...r,
      budgetName: called?.get(positionId ?? "") ?? r.budgetName,
    })) as LedgerEntry[],
    count: t.count,
    inCents: t.inCents,
    outCents: t.outCents,
    netCents: t.inCents - t.outCents,
    from,
    to,
  };
}

/** HQ's starting categories, then any used since, in the order they were first used. */
export async function listCategories(db: Database): Promise<string[]> {
  const used = await db
    .select({
      name: ledgerEntries.category,
      first: sql`min(${ledgerEntries.recordedAt})`,
    })
    .from(ledgerEntries)
    .groupBy(ledgerEntries.category)
    .orderBy(asc(sql`min(${ledgerEntries.recordedAt})`));
  const starting = new Set<string>(STARTING_CATEGORIES);
  return [
    ...STARTING_CATEGORIES,
    ...used.map((u) => u.name).filter((n) => !starting.has(n)),
  ];
}

/** Whether anything is in the ledger at all, filters aside. */
export async function ledgerHasEntries(db: Database): Promise<boolean> {
  const [row] = await db
    .select({ id: ledgerEntries.id })
    .from(ledgerEntries)
    .limit(1);
  return Boolean(row);
}
