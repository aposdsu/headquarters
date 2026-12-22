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
});
