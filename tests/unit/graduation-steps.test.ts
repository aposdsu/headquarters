import { describe, expect, it } from "vitest";
import {
  graduatedMessage,
  graduationMoves,
  graduationRows,
  graduationStep,
  keepPositions,
  laterStatus,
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
  firstName: id,
  initials: "",
  pronouns: null,
  photoUrl: null,
  values: {},
  positionIds: [],
  emailEditable: false,
  bounced: false,
  bouncedOn: null,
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

  it("warns about a different status already recorded for a later term", () => {
    const note = (id: string, termId: string) =>
      laterStatus(
        { id, ...graduationStep(withLater, id, termId) },
        withLater,
        termId,
      );
    const withLater = {
      ...graduation,
      statuses: {
        spring: { ben: "active", cam: "pnm", dee: "pnm", gus: "active" },
        fall: { ben: "active", cam: "active", dee: "pnm" },
        next: { ben: "active", dee: "alumni" },
      },
    };
    expect(note("ben", "spring")).toBe(
      "Already set to Active for Fall 2027 and Spring 2028, which this doesn't change.",
    );
    // The same as the step they're about to take.
    expect(note("cam", "spring")).toBeNull();
    expect(note("dee", "spring")).toBe(
      "Already set to Potential New Member for Fall 2027 and Alumni for Spring 2028, which this doesn't change.",
    );
    // Only terms after the one chosen count.
    expect(note("dee", "fall")).toBe(
      "Already set to Alumni for Spring 2028, which this doesn't change.",
    );
    expect(note("ben", "fall")).toBe(
      "Already set to Active for Spring 2028, which this doesn't change.",
    );
    expect(note("gus", "spring")).toBeNull();
  });

  it("says what really changed when someone was left as they are", () => {
    const said = (moved: number, statusChanged: number, orderChanged: number) =>
      graduatedMessage(moved, { statusChanged, orderChanged });
    expect(said(3, 0, 0)).toBe("Graduated 3 members.");
    expect(said(1, 1, 0)).toBe(
      "Graduated 1 member. 1 person's status had already changed, so HQ left it alone.",
    );
    expect(said(2, 0, 1)).toBe(
      "Graduated 2 members. The graduation order has changed, so HQ left 1 person's status alone.",
    );
    expect(said(2, 3, 3)).toBe(
      "Graduated 2 members. 3 people's statuses had already changed, so HQ left them alone. The graduation order has changed, so HQ left 3 people's statuses alone.",
    );
    expect(said(0, 2, 0)).toBe(
      "Nobody graduated. Their statuses had already changed.",
    );
    expect(said(0, 0, 2)).toBe(
      "Nobody graduated. The graduation order has changed. Select them again to see who moves where.",
    );
    expect(said(0, 1, 1)).toBe(
      "Nobody graduated. Their statuses or the graduation order had changed. Select them again to see who moves where.",
    );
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
