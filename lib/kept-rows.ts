import { samePlain } from "@/lib/plain-text";

/** A row of a list the member adds to. A saved row has the same key on every visit. */
type Row = { key: string; id?: string };

/** What's kept of a list: its rows, and the saved ones the page opened with. */
export type KeptRows<T extends Row> = { rows: T[]; saved: T[] };

/** Gives saved rows with no id of their own keys that are the same on every visit. */
export function keySaved<T extends object>(
  rows: T[],
  nameOf: (row: T) => string,
): (T & { key: string })[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const name = nameOf(row);
    const nth = (seen.get(name) ?? 0) + 1;
    seen.set(name, nth);
    return { ...row, key: `saved-${nth}-${name}` };
  });
}

/** The member's changes to a row, on top of the row as it's saved now. */
function changedFrom<T extends Row>(was: T, row: T, is: T): T {
  const result = { ...is };
  for (const field of Object.keys(row) as (keyof T)[]) {
    if (field === "key" || field === "id") continue;
    if (!samePlain(row[field], was[field])) result[field] = row[field];
  }
  return result;
}

/**
 * The rows to show once the member is back. Theirs are matched to the saved
 * ones by key, never by place, and only the fields they changed are put back:
 * someone else may have changed the rest in the meantime. A row they added or
 * renamed that has been saved since, as when a save's answer never arrived,
 * takes on the saved one, so it isn't there twice. `nameOf` is what a list has
 * only one of, or "" while that isn't filled in.
 */
export function mergeRows<T extends Row>(
  kept: KeptRows<T>,
  saved: T[],
  nameOf: (row: T) => string,
): T[] {
  const before = new Map(kept.saved.map((r) => [r.key, r]));
  const now = new Map(saved.map((r) => [r.key, r]));
  const theirs = new Set(kept.rows.map((r) => r.key));
  const others = saved.filter((r) => !before.has(r.key) && !theirs.has(r.key));
  const takeNamed = (name: string): T | undefined => {
    const at = name ? others.findIndex((r) => nameOf(r) === name) : -1;
    return at < 0 ? undefined : others.splice(at, 1)[0];
  };

  const rows = kept.rows.flatMap((row) => {
    const was = before.get(row.key);
    const is = now.get(row.key);
    if (!was) {
      const found = takeNamed(nameOf(row));
      return found
        ? [{ ...found, ...row, key: found.key, id: found.id }]
        : [row];
    }
    if (samePlain(row, was)) return is ? [is] : [];
    if (!is) {
      const found = takeNamed(nameOf(row));
      return [found ? changedFrom(was, row, found) : row];
    }
    const merged = changedFrom(was, row, is);
    // With no id, a row someone else saved under the new name is the same one.
    if (merged.id === undefined) takeNamed(nameOf(merged));
    return [merged];
  });
  return [...rows, ...others];
}
