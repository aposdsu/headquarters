import { describe, expect, it } from "vitest";
import { baseNow, keySaved, mergeRows, savedHere } from "@/lib/kept-rows";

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

  // Rows the form added and saved itself are kept as they were sent, under the
  // keys they had before the server gave them their own.
  describe("after the form saved rows it added", () => {
    const L = added("sent-1", "L", "3");
    const now = [S, M, saved("L", "3")];

    it("keeps one of them off when it's removed again", () => {
      expect(merge([S, M], [S, M, L], now)).toEqual([S, M]);
    });

    it("puts a new name and price on the row it was saved as", () => {
      const changed = { ...L, name: "Large", price: "4" };
      expect(merge([S, M, changed], [S, M, L], now)).toEqual([
        S,
        M,
        { ...saved("L", "3"), name: "Large", price: "4" },
      ]);
    });

    it("tells two rows of one name apart when one is removed or changed", () => {
      const sent = [added("a", "A", "1"), added("b", "A", "2")];
      const [first, second] = [
        { ...saved("A", "1"), key: "x", id: "x" },
        { ...saved("A", "2"), key: "y", id: "y" },
      ];
      // Whichever order they're saved in.
      for (const both of [
        [first!, second!],
        [second!, first!],
      ]) {
        expect(merge([sent[1]!], sent, both)).toEqual([second]);
        expect(
          merge([sent[0]!, { ...sent[1]!, price: "9" }], sent, both),
        ).toEqual([first, { ...second!, price: "9" }]);
      }
    });

    it("keeps each row's own change when two of them trade names", () => {
      const sent = [added("a", "A", "1"), added("b", "B", "2")];
      const both = [saved("A", "1"), saved("B", "2")];
      const traded = [
        { ...sent[0]!, name: "B" },
        { ...sent[1]!, name: "A" },
      ];
      expect(merge(traded, sent, both)).toEqual([
        { ...both[0]!, name: "B" },
        { ...both[1]!, name: "A" },
      ]);
    });

    it("doesn't take a row someone else has since given that name for one that's gone", () => {
      const before = byName([row("S", "1")]);
      // Renamed and saved here; then someone else removed it and added an S.
      const sent = rename(before, "Small");
      const theirs = byName([row("S", "7")]);
      expect(bare(mergeNamed(sent, sent, theirs))).toEqual([row("S", "7")]);
    });

    it("finds a renamed row that's keyed by its name, and what's changed on it since", () => {
      const before = byName([row("S", "1"), row("M", "2")]);
      const sent = rename(before, "Small", "M");
      const nowSaved = byName(sent);
      expect(bare(mergeNamed([sent[1]!], sent, nowSaved))).toEqual([
        row("M", "2"),
      ]);
      expect(bare(mergeNamed(rename(sent, "S", "M"), sent, nowSaved))).toEqual([
        row("S", "1"),
        row("M", "2"),
      ]);
    });
  });
});

describe("the saved rows a list's changes are made from", () => {
  const rowsOf = (...names: string[]) => names.map((name) => ({ key: name }));
  const opened = rowsOf("Pledge", "Brother");
  const added = rowsOf("Pledge", "Brother", "Grad");
  const start = { from: opened, behind: null };

  it("stays what this form saved when a row it added is taken off before the page shows the save", () => {
    let base = baseNow(start, added, opened);
    // Taken off while the save was on its way, so the list is as it opened.
    base = baseNow(base, opened, opened);
    base = baseNow(savedHere(added, opened), opened, opened);
    expect(base.from).toEqual(added);
    // The page shows the save, with the row in it.
    base = baseNow(base, opened, added);
    expect(base.from).toEqual(added);
  });

  it("stays what this form saved on a page that never shows the save, such as one gone back to", () => {
    let base = baseNow(savedHere(added, opened), added, opened);
    base = baseNow(base, opened, opened);
    expect(base.from).toEqual(added);
  });

  it("moves to what's saved once the list shows just that, whoever saved it", () => {
    // Someone else's, taken on with nothing changed here.
    expect(baseNow(start, added, added).from).toEqual(added);
    // Someone else's after this form's own save.
    const other = rowsOf("Brother");
    const base = baseNow(savedHere(added, opened), added, added);
    expect(baseNow(base, other, other).from).toEqual(other);
  });

  it("doesn't move to someone else's save under what's changed here", () => {
    const changed = rowsOf("Pledge");
    expect(baseNow(start, changed, added).from).toEqual(opened);
  });

  it("moves back to the rows it opened with when that's what's saved again", () => {
    // The page showed this form's save, then someone else undid it.
    const shown = baseNow(savedHere(added, opened), added, added);
    expect(baseNow(shown, opened, opened).from).toEqual(opened);
  });

  it("is settled, so working it out again changes nothing", () => {
    for (const [base, rows, saved] of [
      [start, opened, opened],
      [start, added, added],
      [savedHere(added, opened), opened, opened],
      [savedHere(added, opened), opened, added],
      [savedHere(added, added), opened, added],
    ] as const) {
      const once = baseNow(base, [...rows], [...saved]);
      expect(baseNow(once, [...rows], [...saved])).toBe(once);
    }
  });
});
