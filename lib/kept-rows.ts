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

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * The rows to show once the member is back. Theirs are matched to the saved
 * ones by key, never by place, and only what they changed is put back:
 * someone else may have changed the rest in the meantime. A row they added
 * that has been saved since, as when a save's answer never arrived, takes on
 * the saved one, so it isn't added twice. `nameOf` is what a list has only one
 * of, or "" while that isn't filled in.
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

  const rows = kept.rows.flatMap((row) => {
    const was = before.get(row.key);
    if (was) {
      const is = now.get(row.key);
      if (!same(row, was)) return [row];
      return is ? [is] : [];
    }
    const name = nameOf(row);
    const at = name ? others.findIndex((r) => nameOf(r) === name) : -1;
    if (at < 0) return [row];
    const [{ key, id }] = others.splice(at, 1);
    return [id === undefined ? { ...row, key } : { ...row, key, id }];
  });
  return [...rows, ...others];
}
