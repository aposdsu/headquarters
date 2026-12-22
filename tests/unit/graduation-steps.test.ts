import { describe, expect, it } from "vitest";
import {
  graduationMoves,
  graduationRows,
  graduationStep,
  keepPositions,
  stayReason,
  type Graduation,
  type TableMember,
} from "../../server/members/table-view.ts";

const type = (id: string, name: string, pluralName: string) => ({
  id,
  name,
  pluralName,
});
const graduation: Graduation = {
  types: [
    type("active", "Active", "Actives"),
    type("associate", "Associate", "Associates"),
    type("alumni", "Alumni", "Alumni"),
    type("pnm", "Potential New Member", "Potential New Members"),
  ],
  order: ["pnm", "active", "alumni"],
  terms: [
    { id: "spring", name: "Spring 2027" },
    { id: "fall", name: "Fall 2027" },
    { id: "next", name: "Spring 2028" },
  ],
  statuses: {
    spring: {
      ana: "alumni",
      ben: "active",
      cam: "pnm",
      dee: "pnm",
      eli: "associate",
    },
    fall: { cam: "active" },
  },
  holders: {},
  canSetOrder: true,
};

const member = (id: string): TableMember => ({
  id,
  name: id,
  initials: "",
  pronouns: null,
  photoUrl: null,
  values: {},
  positionIds: [],
  emailEditable: false,
  bounced: false,
  lastSignedIn: null,
});
const everyone = ["ana", "ben", "cam", "dee", "eli", "fay"].map(member);
const rowsFor = (termId: string) =>
  graduationRows(everyone, graduation, termId);

describe("graduating along the order", () => {
  it("takes each person one step from their own status, those who stay last", () => {
    expect(rowsFor("spring").map((r) => [r.id, r.from, r.to])).toEqual([
      ["ben", "active", "alumni"],
      ["cam", "pnm", "active"],
      ["dee", "pnm", "active"],
      ["ana", "alumni", null],
      ["eli", "associate", null],
      ["fay", null, null],
    ]);
  });

  it("starts a later term from the latest status recorded up to it", () => {
    const step = (id: string, term: string) =>
      graduationStep(graduation, id, term);
    expect(step("cam", "spring")).toEqual({ from: "pnm", to: "active" });
    expect(step("cam", "fall")).toEqual({ from: "active", to: "alumni" });
    expect(step("cam", "next")).toEqual({ from: "active", to: "alumni" });
    expect(step("dee", "next")).toEqual({ from: "pnm", to: "active" });
  });

  it("groups who moves by step, in the order", () => {
    const moves = graduationMoves(rowsFor("spring"), graduation);
    expect(moves.map((m) => [m.heading, m.rows.map((r) => r.id)])).toEqual([
      ["2 Potential New Members become Active", ["cam", "dee"]],
      ["1 Active becomes Alumni", ["ben"]],
    ]);
  });

  it("says why someone stays", () => {
    const reasons = rowsFor("spring")
      .filter((r) => !r.to)
      .map((r) => stayReason(r, graduation, "Spring 2027"));
    expect(reasons).toEqual([
      "Alumni, the last status in the order",
      "Associate, not in the graduation order",
      "No status in Spring 2027",
    ]);
  });

  it("names up to three people who keep a position", () => {
    expect(
      [[], ["Ana"], ["Ana", "Ben"], ["Ana", "Ben", "Cam"]].map(keepPositions),
    ).toEqual([
      "",
      "Ana keeps their position.",
      "Ana and Ben keep their positions.",
      "Ana, Ben and Cam keep their positions.",
    ]);
    expect(keepPositions(["Ana", "Ben", "Cam", "Dee", "Eli", "Fay"])).toBe(
      "Ana, Ben and 4 others keep their positions.",
    );
  });
});
