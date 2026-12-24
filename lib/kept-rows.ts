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
function changedFrom<T extends Row>(was: T | undefined, row: T, is: T): T {
  const result = { ...is };
  for (const field of Object.keys(row) as (keyof T)[]) {
    if (field === "key" || field === "id") continue;
    if (!was || !samePlain(row[field], was[field])) result[field] = row[field];
  }
  return result;
}

/** Whether two rows hold the same, whatever they're keyed by. */
function sameValues<T extends Row>(a: T, b: T): boolean {
  const bare = (row: T) => ({ ...row, key: undefined, id: undefined });
  return samePlain(bare(a), bare(b));
}

/** How many rows would have to go or be added to turn one list into another. */
function distance<T extends Row>(a: T[], b: T[]): number {
  const left = [...b];
  for (const row of a) {
    const at = left.findIndex((r) => sameValues(row, r));
    if (at >= 0) left.splice(at, 1);
  }
  const shared = b.length - left.length;
  return a.length + b.length - 2 * shared;
}

/**
 * The kept rows under the keys and ids they're saved with now. A row added and
 * then saved got its own from the server, and one with no id is keyed by its
 * name, so what the form saved itself is found again by name: the same row
 * first, then in the order they're in. A saved row is only ever one of them.
 */
function asSaved<T extends Row>(
  kept: KeptRows<T>,
  saved: T[],
  nameOf: (row: T) => string,
): KeptRows<T> {
  const left = new Set(saved);
  const found = new Map<string, T>();
  const find = (fits: (was: T, is: T) => boolean) => {
    for (const was of kept.saved) {
      if (found.has(was.key)) continue;
      const is = [...left].find((r) => fits(was, r));
      if (!is) continue;
      found.set(was.key, is);
      left.delete(is);
    }
  };
  const byKey = (row: T) => row.id !== undefined || nameOf(row) === "";
  const sameName = (was: T, is: T) => !byKey(was) && nameOf(was) === nameOf(is);
  find((was, is) => byKey(was) && was.key === is.key);
  find((was, is) => sameName(was, is) && sameValues(was, is));
  find(sameName);

  const keys = new Set(saved.map((r) => r.key));
  const under = (row: T): T => {
    if (!kept.saved.some((r) => r.key === row.key)) return row;
    const is = found.get(row.key);
    if (is) return { ...row, key: is.key, ...(is.id && { id: is.id }) };
    // Gone since, and its key may be another row's by now.
    return keys.has(row.key) ? { ...row, key: `${row.key}-before` } : row;
  };
  return { rows: kept.rows.map(under), saved: kept.saved.map(under) };
}

/**
 * The rows to show once the member is back. Each of theirs is matched to at
 * most one saved row, never by place, and only the fields they changed are put
 * back: someone else may have changed the rest in the meantime.
 *
 * A row with no id is keyed by its name, and names can trade places. If the
 * member's save landed and only its answer was lost, a name now belongs to the
 * row they gave it to; if it didn't, to the row that had it before. The saved
 * rows tell which, by being closer to theirs or to the ones the page opened
 * with. `nameOf` is what a list has only one of, or "" while that isn't filled
 * in.
 */
export function mergeRows<T extends Row>(
  asKept: KeptRows<T>,
  saved: T[],
  nameOf: (row: T) => string,
): T[] {
  const kept = asSaved(asKept, saved, nameOf);
  const unsaved = distance(kept.rows, saved);
  const landed = unsaved === 0 || unsaved < distance(kept.saved, saved);
  const before = new Map(kept.saved.map((r) => [r.key, r]));
  const left = new Set(saved);
  const matches = new Map<T, T>();
  const match = (fits: (row: T, is: T) => boolean) => {
    for (const row of kept.rows) {
      if (matches.has(row)) continue;
      const is = [...left].find((r) => fits(row, r));
      if (!is) continue;
      matches.set(row, is);
      left.delete(is);
    }
  };

  const isNew = (is: T) => !before.has(is.key);
  const sameKey = (row: T, is: T) => row.key === is.key;
  // A row with an id is only ever itself, and one without only takes an id the
  // page hadn't seen.
  const sameName = (row: T, is: T) =>
    nameOf(row) !== "" &&
    nameOf(row) === nameOf(is) &&
    row.id === undefined &&
    (is.id === undefined || isNew(is));
  const renamed = (row: T) => {
    const was = before.get(row.key);
    return was !== undefined && nameOf(was) !== nameOf(row);
  };

  if (landed) {
    match((row, is) => sameName(row, is) && sameValues(row, is));
    match(sameName);
    match(sameKey);
  } else {
    // Someone else has added the name the member changed theirs to.
    match((row, is) => renamed(row) && isNew(is) && sameName(row, is));
    match(sameKey);
    match((row, is) => (isNew(row) || renamed(row)) && sameName(row, is));
  }

  const taken = new Set(saved.map((r) => r.key));
  const rows = kept.rows.flatMap((row) => {
    const was = before.get(row.key);
    const is = matches.get(row);
    if (is) return [changedFrom(was, row, is)];
    // Someone else removed a row the member hadn't changed.
    if (was && samePlain(row, was)) return [];
    return [taken.has(row.key) ? { ...row, key: `${row.key}-kept` } : row];
  });
  return [...rows, ...[...left].filter(isNew)];
}

/** The saved rows a list's changes are made from. */
export type RowsBase<T extends Row> = {
  from: T[];
  /**
   * What the page showed as saved when this form saved something else. Until it
   * shows another, it's behind: rows that match it are a change since the save.
   */
  behind: T[] | null;
};

/** The base once this form has saved `sent`, while the page shows `saved`. */
export const savedHere = <T extends Row>(
  sent: T[],
  saved: T[],
): RowsBase<T> => ({
  from: sent,
  behind: samePlain(sent, saved) ? null : saved,
});

/**
 * The base for the rows as they are now: the same one, unless the list shows
 * just what's saved. Nothing in it is theirs then, so it starts from there. Not
 * someone else's save under what's changed here, or a row they added would look
 * like one taken off.
 */
export function baseNow<T extends Row>(
  base: RowsBase<T>,
  rows: T[],
  saved: T[],
): RowsBase<T> {
  if (base.behind && samePlain(base.behind, saved)) return base;
  if (!samePlain(base.from, saved) && samePlain(rows, saved)) {
    return { from: saved, behind: null };
  }
  return base.behind ? { ...base, behind: null } : base;
}
