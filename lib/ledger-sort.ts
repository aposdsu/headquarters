/**
 * What the ledger is ordered by: the newest or the largest first, or "-up" for
 * the other way round. In and Out leave the entries without one until last.
 */
export const LEDGER_SORTS = [
  "date",
  "date-up",
  "amount",
  "amount-up",
  "in",
  "in-up",
  "out",
  "out-up",
] as const;

export type LedgerSort = (typeof LEDGER_SORTS)[number];
export type LedgerSortColumn = "date" | "amount" | "in" | "out";

/** The order pressing a column's header asks for. */
export const pressed = (
  column: LedgerSortColumn,
  now: LedgerSort,
): LedgerSort => (now === column ? `${column}-up` : column);
