import { expect, it } from "vitest";
import { SavedRows } from "@/lib/saved-rows.ts";

// The closing list shows a decision before it's saved. Whatever order saves
// overlap in, a row ends on its newest unsaved choice or what was last saved.

type Row = { memberId: string; decision: string | null };
const row = (memberId: string, decision: string | null = null): Row => ({
  memberId,
  decision,
});
const shown = (rows: Row[]) =>
  Object.fromEntries(rows.map((r) => [r.memberId, r.decision]));

function overlapping() {
  const start = [row("ana"), row("ben")];
  const book = new SavedRows(start);
  const all = [row("ana", "approved"), row("ben", "approved")];
  const one = [row("ana", "rejected")];
  return { book, all, one, rows: book.show(book.show(start, all), one) };
}

it("goes back to what was saved when two overlapping saves both fail", () => {
  const { book, all, one, rows } = overlapping();
  const afterFirst = book.settle(all)(rows);
  expect(shown(afterFirst)).toEqual({ ana: "rejected", ben: null });
  expect(shown(book.settle(one)(afterFirst))).toEqual({ ana: null, ben: null });
});

it("goes back to the first save when only the second fails", () => {
  const { book, all, one, rows } = overlapping();
  const afterFirst = book.settle(all, all)(rows);
  expect(shown(afterFirst)).toEqual({ ana: "rejected", ben: "approved" });
  expect(shown(book.settle(one)(afterFirst))).toEqual({
    ana: "approved",
    ben: "approved",
  });
});

it("shows the decision that stood in place of the one sent", () => {
  const { book, rows, all, one } = overlapping();
  const stood = [row("ana", "excused"), all[1]!];
  const afterFirst = book.settle(all, stood)(rows);
  expect(shown(book.settle(one)(afterFirst))).toEqual({
    ana: "excused",
    ben: "approved",
  });
});

it("shows what someone else changed about anyone, but not over a change still being saved", () => {
  const start = [row("ana"), row("ben"), row("cam")];
  const book = new SavedRows(start);
  const ana = [row("ana", "approved")];
  const ben = [row("ben", "excused")];
  const rows = book.show(book.show(start, ana), ben);
  // Another officer rejected all three; ana's save is answered first.
  const now = ["ana", "ben", "cam"].map((id) => row(id, "rejected"));
  const after = book.settle(ana, now)(rows);
  expect(shown(after)).toEqual({
    ana: "rejected",
    ben: "excused",
    cam: "rejected",
  });
  expect(shown(book.settle(ben)(after))).toMatchObject({ ben: "rejected" });
});
