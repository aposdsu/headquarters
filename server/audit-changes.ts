import type { AuditChange, AuditRecord } from "./audit-record.ts";

// Turning one save into its audit entries: one for each field it changed,
// with the old and new values in words, so the log's Field, Before and After
// columns each hold one thing.

type Entry = Omit<AuditRecord, "action">;

/**
 * One field's values before and after the save, as the screen shows them, or
 * that a field never kept changed. Null for a field the save didn't touch.
 */
export type FieldChange = AuditChange | null;

/**
 * An entry for each field whose value changed, on the same record. With none
 * changed, the one entry without a field, so the save is still recorded.
 */
export function fieldEntries(
  base: Entry,
  changes: readonly FieldChange[],
): Entry[] {
  const changed = changes.filter(
    (c): c is AuditChange =>
      c !== null && ("withheld" in c || (c.before ?? "") !== (c.after ?? "")),
  );
  if (!changed.length) return [base];
  return changed.map((change) => ({ ...base, change }));
}

/** A list of things as one value: "Approve hours, Post announcements". */
export function listValue(items: readonly string[]): string {
  return items.toSorted((a, b) => a.localeCompare(b)).join(", ");
}
