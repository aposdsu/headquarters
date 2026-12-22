import { describe, expect, it } from "vitest";
import { keySaved, mergeRows } from "@/lib/kept-rows";

type Row = { key: string; id?: string; name: string; price: string };
const saved = (name: string, price = "1"): Row => ({
  key: `saved-${name}`,
  id: name,
  name,
  price,
});
const added = (key: string, name: string, price = "1"): Row => ({
  key,
  name,
  price,
});
const merge = (rows: Row[], before: Row[], now: Row[]) =>
  mergeRows({ rows, saved: before }, now, (r) => r.name.toLowerCase());

type Named = { key: string; name: string; price: string };
const nameOf = (r: { name: string }) => r.name.toLowerCase();
const byName = (rows: { name: string; price: string }[]) =>
  keySaved(rows, nameOf);
const mergeNamed = (rows: Named[], before: Named[], now: Named[]) =>
  mergeRows({ rows, saved: before }, now, nameOf);

describe("mergeRows", () => {
  const S = saved("S");
  const M = saved("M");

  it("brings back rows that were added, changed and removed", () => {
    const changed = { ...M, name: "Medium" };
    const L = added("new", "L");
    expect(merge([changed, L], [S, M], [S, M])).toEqual([changed, L]);
  });

  it("keeps a row the member didn't change as it's saved now", () => {
    const dearer = { ...S, price: "9" };
    const L = added("new", "L");
    expect(merge([S, M, L], [S, M], [dearer, M])).toEqual([dearer, M, L]);
  });

  it("leaves out an unchanged row someone else removed, and shows one they added", () => {
    const XL = saved("XL");
    expect(merge([S, M], [S, M], [M, XL])).toEqual([M, XL]);
  });

  it("keeps what the member changed in a row someone else removed", () => {
    const changed = { ...S, price: "3" };
    expect(merge([changed, M], [S, M], [M])).toEqual([changed, M]);
  });

  it("matches an added row that has been saved since, so it isn't added twice", () => {
    const L = added("new", "l", "5");
    expect(merge([S, L], [S], [S, saved("L")])).toEqual([
      S,
      { ...L, key: "saved-L", id: "L" },
    ]);
  });

  it("matches each saved row once, and never one that isn't named yet", () => {
    const rows = [added("a", "L"), added("b", "L"), added("c", "")];
    const now = [saved("L"), saved("")];
    expect(merge(rows, [], now).map((r) => r.key)).toEqual([
      "saved-L",
      "b",
      "c",
      "saved-",
    ]);
  });

  it("gives the same rows when it runs again", () => {
    const L = added("new", "L");
    const once = merge([S, L], [S], [S, saved("L")]);
    expect(merge([S, L], [S], [S, saved("L")])).toEqual(once);
  });

  it("matches a renamed row to the one it was saved as, so it isn't there twice", () => {
    const [A] = byName([{ name: "A", price: "2" }]);
    const now = byName([{ name: "B", price: "2" }]);
    expect(mergeNamed([{ ...A!, name: "B" }], [A!], now)).toEqual(now);
  });

  it("doesn't repeat a name someone else added while the old one is still there", () => {
    const [A] = byName([{ name: "A", price: "2" }]);
    const now = byName([
      { name: "A", price: "2" },
      { name: "B", price: "2" },
    ]);
    const merged = mergeNamed([{ ...A!, name: "B" }], [A!], now);
    expect(merged.map((r) => r.name)).toEqual(["B"]);
  });

  it("puts back only the fields the member changed in a row", () => {
    const renamed = { ...M, name: "Medium" };
    const dearer = { ...M, price: "15" };
    expect(merge([renamed], [M], [dearer])).toEqual([
      { ...dearer, name: "Medium" },
    ]);
  });

  it("puts back only the changed fields when the renamed row was saved since", () => {
    const [A] = byName([{ name: "A", price: "2" }]);
    const now = byName([{ name: "B", price: "3" }]);
    expect(mergeNamed([{ ...A!, name: "B" }], [A!], now)).toEqual(now);
  });

  const row = (name: string, price: string) => ({ name, price });
  const bare = (rows: Named[]) => rows.map((r) => row(r.name, r.price));
  /** The saved rows with new names, as the member left them. */
  const rename = (rows: Named[], ...names: string[]) =>
    rows.map((r, i) => ({ ...r, name: names[i]! }));

  it.each([
    ["traded names", ["A", "B"], ["B", "A"]],
    ["moved names along", ["S", "M"], ["M", "L"]],
  ])("keeps each row's own price after it %s", (_, from, to) => {
    const before = byName([row(from[0]!, "10"), row(from[1]!, "12")]);
    const theirs = rename(before, ...to);
    const wanted = [row(to[0]!, "10"), row(to[1]!, "12")];
    // Whether or not the save had landed.
    expect(bare(mergeNamed(theirs, before, before))).toEqual(wanted);
    expect(bare(mergeNamed(theirs, before, byName(wanted)))).toEqual(wanted);
  });

  it("keeps someone else's price for a row whose new name had been saved", () => {
    const before = byName([row("S", "10"), row("M", "12")]);
    const now = byName([row("M", "10"), row("L", "13")]);
    expect(bare(mergeNamed(rename(before, "M", "L"), before, now))).toEqual(
      bare(now),
    );
  });

  it("keeps the second of two rows of one name when the first is removed", () => {
    const before = byName([row("A", "1"), row("A", "2")]);
    const theirs = [before[1]!];
    const wanted = [row("A", "2")];
    expect(bare(mergeNamed(theirs, before, before))).toEqual(wanted);
    expect(bare(mergeNamed(theirs, before, byName(wanted)))).toEqual(wanted);
  });

  it("shows someone else's price for the name a row was changed to", () => {
    const before = byName([row("M", "12")]);
    const now = byName([row("M", "12"), row("Medium", "15")]);
    expect(bare(mergeNamed(rename(before, "Medium"), before, now))).toEqual([
      row("Medium", "15"),
    ]);
  });

  it("keeps a second row of the same name that someone else added", () => {
    const before = byName([row("A", "1")]);
    const now = byName([row("A", "1"), row("A", "5")]);
    const theirs = [{ ...before[0]!, price: "3" }];
    expect(bare(mergeNamed(theirs, before, now))).toEqual([
      row("A", "3"),
      row("A", "5"),
    ]);
  });

  it("never gives two rows the same key", () => {
    const before = byName([row("A", "1")]);
    const theirs = [...rename(before, "X"), { key: "new", ...row("A", "9") }];
    const merged = mergeNamed(theirs, before, byName([row("A", "9")]));
    expect(bare(merged)).toEqual([row("X", "1"), row("A", "9")]);
    expect(new Set(merged.map((r) => r.key)).size).toBe(2);
  });

  it("keeps a trade of names and a new price that match another saved row", () => {
    const before = byName([row("C", "1"), row("F", "3")]);
    const theirs = rename(before, "F", "C").map((r, i) =>
      i === 0 ? { ...r, price: "3" } : r,
    );
    const wanted = [row("F", "3"), row("C", "3")];
    expect(bare(mergeNamed(theirs, before, before))).toEqual(wanted);
    expect(bare(mergeNamed(theirs, before, byName(wanted)))).toEqual(wanted);
  });

  it("keeps rows of one name that only changed places", () => {
    const before = byName([row("B", "2"), row("B", "1")]);
    const theirs = [before[1]!, { key: "new", ...row("B", "2") }];
    const wanted = [row("B", "1"), row("B", "2")];
    expect(bare(mergeNamed(theirs, before, byName(wanted)))).toEqual(wanted);
  });
});
