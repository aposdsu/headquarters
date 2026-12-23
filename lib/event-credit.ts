type Row = { requirementId: string };

// Placeholder copy, not yet worded by the designer.
export const ALREADY_LISTED =
  "This requirement is already on the list. Choose another one.";

/**
 * The first row that lists a requirement again, or null. Each amount changed at
 * closing belongs to one requirement, so a list has it once. An event saved
 * with it more often before keeps those rows.
 */
export function requirementTwice(
  rows: Row[],
  saved: Row[] = [],
): number | null {
  const count = (list: Row[], id: string) =>
    list.filter((r) => r.requirementId === id).length;
  const at = rows.findIndex(
    ({ requirementId }, i) =>
      requirementId !== "" &&
      count(rows.slice(0, i + 1), requirementId) >
        Math.max(1, count(saved, requirementId)),
  );
  return at === -1 ? null : at;
}
