import { expect, it } from "vitest";
import { takenOff } from "@/app/(app)/(shell)/groups/assign/taken-off.ts";

const groups = [
  {
    id: "board",
    name: "Executive Board",
    isExecutiveBoard: true,
    isTesters: false,
    positions: [
      {
        id: "president",
        name: "President",
        called: "President",
        holderIds: [],
      },
      {
        id: "treasurer",
        name: "Treasurer",
        called: "Treasurer",
        holderIds: [],
      },
    ],
  },
  {
    id: "service",
    name: "Service",
    isExecutiveBoard: false,
    isTesters: false,
    positions: [
      {
        id: "chair",
        name: "Service Chair",
        called: "Service Chair",
        holderIds: [],
      },
    ],
  },
];
const saved = {
  president: ["diego"],
  treasurer: ["maya", "diego"],
  chair: ["grace"],
};
const off = (chosen: Partial<typeof saved>) =>
  takenOff(groups, saved, { ...saved, ...chosen }).map((o) => [
    o.memberId,
    o.position,
    o.stopsBeingOfficer,
  ]);

it("lists nobody when people are only added", () => {
  expect(off({})).toEqual([]);
  expect(off({ chair: ["grace", "maya"] })).toEqual([]);
});

it("says who stops being an officer: someone left with no executive board position", () => {
  expect(off({ treasurer: ["diego"] })).toEqual([["maya", "Treasurer", true]]);
  // Still the President.
  expect(off({ treasurer: ["maya"] })).toEqual([["diego", "Treasurer", false]]);
  // Swapped onto another position on the board.
  expect(off({ president: ["maya"], treasurer: ["diego"] })).toEqual([
    ["diego", "President", false],
    ["maya", "Treasurer", false],
  ]);
  // Never an officer through this one.
  expect(off({ chair: [] })).toEqual([["grace", "Service Chair", false]]);
});

it("says it once for someone taken off two", () => {
  expect(off({ president: [], treasurer: ["maya"] })).toEqual([
    ["diego", "President", true],
    ["diego", "Treasurer", false],
  ]);
});

const rows = (
  chosen: Partial<typeof saved>,
  elsewhere: Record<string, string[]>,
) =>
  takenOff(groups, saved, { ...saved, ...chosen }, elsewhere).map((o) => [
    o.memberId,
    o.position,
    o.stopsBeingOfficer,
    o.losesNow,
  ]);

it("goes by who has the position since a finished hand-over: this term's holder has already lost it", () => {
  // Maya stopped being an officer when it was handed to Grace.
  expect(rows({ treasurer: ["diego"] }, { treasurer: ["grace"] })).toEqual([
    ["maya", "Treasurer", false, false],
  ]);
  // Diego leaves the board, but he's next term's Treasurer and has it now.
  expect(
    rows({ president: [], treasurer: ["maya"] }, { treasurer: ["diego"] }),
  ).toEqual([
    ["diego", "President", false, true],
    ["diego", "Treasurer", false, false],
  ]);
});

it("for next term, says who loses a position already handed to them", () => {
  // Treasurer has been handed over; this term's holders have the rest.
  const now = { president: ["grace"], chair: [] };
  expect(rows({ president: [], treasurer: ["diego"] }, now)).toEqual([
    ["diego", "President", false, false],
    ["maya", "Treasurer", true, true],
  ]);
  // Still an officer through what she holds this term.
  expect(
    rows({ treasurer: ["diego"] }, { president: ["maya"], chair: [] }),
  ).toEqual([["maya", "Treasurer", false, true]]);
});

it("in a break or for a past term, nobody loses anything", () => {
  const nobody = { president: [], treasurer: [], chair: [] };
  expect(rows({ president: [], treasurer: [], chair: [] }, nobody)).toEqual([
    ["diego", "President", false, false],
    ["maya", "Treasurer", false, false],
    ["diego", "Treasurer", false, false],
    ["grace", "Service Chair", false, false],
  ]);
});
