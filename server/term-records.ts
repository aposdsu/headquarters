import { eq, getTableName, is, or } from "drizzle-orm";
import { getTableConfig, PgTable, type PgColumn } from "drizzle-orm/pg-core";
import type { TermRecords } from "../lib/term-changes.ts";
import type { Database } from "./db/index.ts";
import * as schema from "./db/schema.ts";

// What records belong to a term. The database refuses to delete a term any of
// them names, so the tables come from the schema's own references to terms: a
// new one is counted without anyone remembering to add it here. One whose rows
// go with the term, or forget it, isn't in the way.

type Words = { one: string; many: string } | { uncounted: string };

/** What each table's rows are called, in the order the list shows them. */
const WORDS: Record<string, Words | undefined> = {
  member_account_types: {
    one: "member's account type",
    many: "members' account types",
  },
  position_holders: { one: "position held", many: "positions held" },
  grants: { one: "role given", many: "roles given" },
  requirement_terms: { one: "requirement", many: "requirements" },
  credits: { one: "credit", many: "credits" },
  tasks: { one: "task", many: "tasks" },
  dues_terms: { uncounted: "dues amounts" },
  fees: { one: "fee", many: "fees" },
  budgets: { one: "budget", many: "budgets" },
  position_transitions: { one: "hand-over", many: "hand-overs" },
  // Placeholder copy from here on, not yet worded by the designer.
  ended_position_holdings: {
    one: "position ended early",
    many: "positions ended early",
  },
  pnm_class_corrections: {
    one: "corrected PNM class",
    many: "corrected PNM classes",
  },
  member_dues: {
    one: "member's changed dues",
    many: "members' changed dues",
  },
  late_fees: { one: "late fee", many: "late fees" },
  member_account_type_changes: {
    one: "account type change",
    many: "account type changes",
  },
};
/** For a table nobody has named yet, so the term is still kept. */
const OTHER: Words = { one: "other record", many: "other records" };

type Held = { name: string; table: PgTable; columns: PgColumn[] };

const referring = Object.values(schema).flatMap((table): Held[] => {
  if (!is(table, PgTable)) return [];
  const columns = getTableConfig(table)
    .foreignKeys.filter((key) => (key.onDelete ?? "no action") === "no action")
    .map((key) => key.reference())
    .filter((to) => to.foreignTable === schema.terms)
    .flatMap((to) => to.columns);
  return columns.length ? [{ name: getTableName(table), table, columns }] : [];
});

const order = Object.keys(WORDS);
const place = (name: string) =>
  order.includes(name) ? order.indexOf(name) : order.length;

/** Every table whose rows belong to a term, and the columns that say which. */
export const TERM_RECORDS = [
  ...referring,
  // Credit is held by a requirement's term rather than the term itself, but
  // it's what officers would miss, so the list names it too.
  {
    name: getTableName(schema.credits),
    table: schema.credits,
    columns: [schema.credits.termId],
  },
]
  .map((held) => ({ ...held, words: WORDS[held.name] }))
  .sort((a, b) => place(a.name) - place(b.name));

/** What records belong to a term, for the refusal to delete it. */
export async function termUsage(
  db: Database,
  termId: string,
): Promise<TermRecords[]> {
  // One read: a count for each table.
  const [counts] = await db
    .select(
      Object.fromEntries(
        TERM_RECORDS.map(({ name, table, columns }) => [
          name,
          db.$count(table, or(...columns.map((c) => eq(c, termId)))),
        ]),
      ),
    )
    .from(schema.terms)
    .where(eq(schema.terms.id, termId));
  return TERM_RECORDS.flatMap(({ name, words = OTHER }): TermRecords[] => {
    const count = Number(counts?.[name] ?? 0);
    if (!count) return [];
    if ("uncounted" in words) return [{ label: words.uncounted }];
    return [{ label: count === 1 ? words.one : words.many, count }];
  });
}
