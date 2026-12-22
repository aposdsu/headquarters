import { expect, it } from "vitest";
import { takenOff } from "@/app/(app)/(shell)/groups/assign/taken-off.ts";

const groups = [
  {
    id: "board",
    name: "Executive Board",
    isExecutiveBoard: true,
    isTesters: false,
    positions: [
      { id: "president", name: "President", holderIds: [] },
      { id: "treasurer", name: "Treasurer", holderIds: [] },
    ],
  },
  {
    id: "service",
    name: "Service",
    isExecutiveBoard: false,
    isTesters: false,
    positions: [{ id: "chair", name: "Service Chair", holderIds: [] }],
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
