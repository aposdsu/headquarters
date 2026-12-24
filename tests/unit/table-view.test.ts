import { describe, expect, it } from "vitest";
import {
  changedCells,
  chosenFrom,
  chosenFromAfter,
  matches,
  NO_FILTER,
  pickedValue,
  shownValue,
  sortMembers,
  readPositions,
  toRow,
  writePositions,
  type Column,
  type TableMember,
} from "../../server/members/table-view.ts";

const columns: Column[] = [
  {
    id: "status",
    label: "Status",
    type: "choice",
    options: [
      { value: "z", label: "Zulu" },
      { value: "a", label: "Alpha" },
    ],
    editable: true,
  },
  { id: "phone", label: "Phone", type: "text", editable: true, fieldId: "f1" },
  { id: "email", label: "Email", type: "email", editable: false },
];

const member = (
  name: string,
  values: Record<string, string | null>,
): TableMember => ({
  id: name,
  name,
  firstName: name,
  initials: "",
  pronouns: null,
  photoUrl: null,
  values,
  positionIds: [],
  emailEditable: false,
  bounced: false,
  bouncedOn: null,
  lastSignedIn: null,
});

const ann = member("Ann", { status: "a", phone: "1" });
const bea = member("Bea", { status: "z", phone: "2" });
const cy = member("Cy", { status: null, phone: null });
const people = [ann, bea, cy];
const names = (list: TableMember[]) => list.map((m) => m.name);

describe("sorting", () => {
  it("sorts choices in their listed order and keeps empty cells last", () => {
    expect(names(sortMembers(people, columns[0]!, 1))).toEqual([
      "Bea",
      "Ann",
      "Cy",
    ]);
    expect(names(sortMembers(people, columns[0]!, -1))).toEqual([
      "Ann",
      "Bea",
      "Cy",
    ]);
  });
});

describe("filtering", () => {
  const found = (filter: Partial<typeof NO_FILTER>, search = "") =>
    names(
      people.filter((m) =>
        matches(m, columns, { ...NO_FILTER, ...filter }, search, 0),
      ),
    );

  it("needs every filter to match", () => {
    expect(found({ status: ["a", "z"] })).toEqual(["Ann", "Bea"]);
    expect(
      found({
        status: ["a", "z"],
        rows: [{ column: "phone", condition: "is", value: "2" }],
      }),
    ).toEqual(["Bea"]);
    expect(
      found({ rows: [{ column: "phone", condition: "empty", value: "" }] }),
    ).toEqual(["Cy"]);
  });

  it("ignores an unfinished row and matches nothing on a hidden column", () => {
    const row = { column: "phone", condition: "contains", value: "" };
    expect(found({ rows: [row] })).toEqual(["Ann", "Bea", "Cy"]);
    expect(
      found({ rows: [{ column: "gone", condition: "is", value: "x" }] }),
    ).toEqual([]);
  });
});

describe("edits", () => {
  it("keeps only real changes in editable columns, as the save action takes them", () => {
    const changed = changedCells(
      { Ann: { phone: "1", status: "z", email: "x@example.test" } },
      people,
      columns,
    );
    expect(changed).toEqual({ Ann: { status: "z" } });
    expect(toRow("Ann", { status: "z", phone: "" }, columns)).toEqual({
      memberId: "Ann",
      status: "z",
      answers: { f1: null },
    });
  });

  it("sends the positions the table showed with the ones chosen", () => {
    expect(toRow("Ann", { position: "p1,p2" }, columns, ["p1"])).toEqual({
      memberId: "Ann",
      positionIds: ["p1", "p2"],
      loadedPositionIds: ["p1"],
    });
  });

  it("marks a position someone comes off as given by mistake, until they're put back on it", () => {
    const off = writePositions(["p2"], ["p1"]);
    expect(readPositions(off)).toEqual({ held: ["p2"], byMistake: ["p1"] });
    expect(toRow("Ann", { position: off }, columns, ["p1", "p2"])).toEqual({
      memberId: "Ann",
      positionIds: ["p2"],
      loadedPositionIds: ["p1", "p2"],
      positionsAddedByMistake: ["p1"],
    });
    // Back to what's saved, so there's nothing left to save.
    expect(writePositions(["p2", "p1"], ["p1"])).toBe("p1,p2");
    expect(readPositions("")).toEqual({ held: [], byMistake: [] });
  });
});

describe("what a choice of positions was made from", () => {
  const ann = (positionIds: string[]) => ({ id: "Ann", positionIds });

  it("is what they held when it began, however often the page is read again", () => {
    const began = chosenFrom({}, ann(["p1"]), "position");
    expect(began).toEqual({ Ann: ["p1"] });
    // Someone else added p2, and the page shows it beside the same choice.
    expect(chosenFrom(began, ann(["p1", "p2"]), "position")).toEqual(began);
    expect(chosenFrom({}, ann(["p1"]), "email")).toEqual({});
  });

  it("stays through a save refused for another cell, and moves on once refused for this one", () => {
    const from = { Ann: ["p1"], Ben: ["p3"] };
    // Ben's row saved, and Ann's email was refused.
    expect(chosenFromAfter(from, [{ memberId: "Ann" }])).toEqual({
      Ann: ["p1"],
    });
    expect(
      chosenFromAfter(from, [{ memberId: "Ann", holds: ["p1", "p2"] }]),
    ).toEqual({ Ann: ["p1", "p2"] });
    expect(chosenFromAfter(from, [{ memberId: "Ann", holds: [] }])).toEqual({
      Ann: [],
    });
  });
});

it("reads the position being added in bulk, not the ones someone holds", () => {
  const position: Column = {
    id: "position",
    label: "Position",
    type: "positions",
    options: [
      { value: "p1", label: "Warden (East)", cell: "Warden" },
      { value: "p2", label: "Scribe", cell: "Scribe" },
    ],
    editable: true,
  };
  expect(pickedValue(position, "p1")).toBe("Warden (East)");
  expect(pickedValue(columns[0]!, "a")).toBe("Alpha");
  expect(pickedValue(columns[1]!, "555 0100")).toBe("555 0100");
  const holder = { ...member("Ana", {}), positionIds: ["p2", "p1"] };
  expect(shownValue(holder, position)).toBe("Scribe, Warden");
});
