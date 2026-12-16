import { describe, expect, it } from "vitest";
import { buildTimeline } from "../../server/members/timeline-order.ts";

const terms = [
  {
    id: "f24",
    name: "Fall 2024",
    startsOn: "2024-08-20",
    endsOn: "2024-12-20",
  },
  {
    id: "s25",
    name: "Spring 2025",
    startsOn: "2025-01-15",
    endsOn: "2025-05-20",
  },
  {
    id: "f25",
    name: "Fall 2025",
    startsOn: "2025-08-20",
    endsOn: "2025-12-20",
  },
];
const base = {
  today: "2025-03-01",
  joinedOn: "2024-09-14",
  terms,
  currentTermId: "s25",
  accountTypes: [
    { termId: "f24", changedOn: null, name: "Potential New Member" },
    { termId: "s25", changedOn: null, name: "Active" },
  ],
  positions: [{ termId: "s25", name: "Historian", group: "Board" }],
  notes: [],
};
const note = (id: string, date: string) => ({
  id,
  date,
  body: id,
  author: null,
  mine: false,
});
const flat = (input: Parameters<typeof buildTimeline>[0]) =>
  buildTimeline(input).map((g) => [
    g.term,
    ...g.entries.map((e) => `${e.kind} ${e.date}`),
  ]);

describe("buildTimeline", () => {
  it("lists terms newest first, with joining last", () => {
    expect(flat(base)).toEqual([
      ["Spring 2025", "position 2025-01-15", "account-type 2025-01-15"],
      ["Fall 2024", "account-type 2024-08-20", "joined 2024-09-14"],
    ]);
  });

  it("puts a same-day note first, and keeps joining last under an older note", () => {
    const notes = [note("same", "2025-01-15"), note("old", "2020-01-01")];
    const later = { ...base, accountTypes: [base.accountTypes[1]!] };
    expect(flat({ ...later, joinedOn: "2025-02-01", notes })).toEqual([
      [
        "Spring 2025",
        "note 2025-01-15",
        "position 2025-01-15",
        "account-type 2025-01-15",
      ],
      ["Fall 2024", "note 2020-01-01", "joined 2025-02-01"],
    ]);
  });

  it("leaves out a term that hasn't begun", () => {
    const positions = [{ termId: "f25", name: "Historian", group: "Board" }];
    expect(flat({ ...base, positions }).map((g) => g[0])).toEqual([
      "Spring 2025",
      "Fall 2024",
    ]);
  });

  it("dates joining from the first term for history added later", () => {
    const [, oldest] = buildTimeline({ ...base, joinedOn: "2026-12-01" });
    expect(oldest.entries.at(-1)).toEqual({
      kind: "joined",
      date: "2024-08-20",
      pnmClass: "Fall 2024",
    });
  });

  it("shows joining alone for a member with no term records", () => {
    const empty = { ...base, accountTypes: [], positions: [] };
    expect(flat(empty)).toEqual([["Fall 2024", "joined 2024-09-14"]]);
    expect(flat({ ...empty, terms: [] })).toEqual([
      [null, "joined 2024-09-14"],
    ]);
  });
});
