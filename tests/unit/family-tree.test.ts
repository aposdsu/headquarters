import { describe, expect, test } from "vitest";
import {
  CARD_WIDTH,
  drawTree,
  indexTree,
  type TreeData,
  type TreeLink,
} from "@/lib/family-tree";

const person = (id: string, year = 2020) => ({
  id,
  name: id,
  firstName: id,
  initials: id.slice(0, 2),
  pronouns: null,
  photoUrl: null,
  status: null,
  pnmClass: `Fall ${year}`,
  classStart: `${year}-08-01`,
  order: year,
});

const official = (bigId: string, littleId: string): TreeLink => ({
  bigId,
  littleId,
  official: true,
});

/** ben → priya → liam, hana → liam (a second big), alex -·- liam. */
const data: TreeData = {
  people: [
    person("ben", 2019),
    person("priya", 2021),
    person("liam", 2023),
    person("hana", 2020),
    person("alex", 2022),
    person("sam"),
  ],
  links: [
    official("ben", "priya"),
    official("priya", "liam"),
    official("hana", "liam"),
    { bigId: "alex", littleId: "liam", official: false },
  ],
  families: [
    { id: "p", name: "Phoenix" },
    { id: "r", name: "Redwood" },
  ],
  lineFamilies: { ben: "p", hana: "r" },
};

describe("the family tree's rules", () => {
  const index = indexTree(data);

  test("a member's line and family follow their first official big", () => {
    expect(index.pathTo("liam")).toEqual(["ben", "priya", "liam"]);
    expect(index.familyOf("liam")?.name).toBe("Phoenix");
  });

  test("a second official big shows the little in that family too", () => {
    expect(index.membersOf("r")).toContain("liam");
    expect(index.familiesOf("liam")).toEqual(["p", "r"]);
  });

  test("an unofficial big changes no line or family", () => {
    expect(index.lines.find((l) => l.rootId === "alex")?.memberIds).toEqual([
      "alex",
    ]);
  });

  test("someone with no links or family is only drawn when looked up", () => {
    expect(index.lines.map((l) => l.rootId)).not.toContain("sam");
    expect(drawTree(index, "all", 120, "sam").nodes.map((n) => n.id)).toContain(
      "sam",
    );
  });

  test("is below follows every link", () => {
    expect(index.isBelow("liam", "alex")).toBe(true);
    expect(index.isBelow("ben", "liam")).toBe(false);
  });
});

describe("the drawing", () => {
  const drawing = drawTree(indexTree(data), "all", 120);

  test("draws someone with two official bigs under both", () => {
    expect(drawing.nodes.filter((n) => n.id === "liam")).toHaveLength(2);
    expect(drawing.solid).toHaveLength(3);
    expect(drawing.dotted.length).toBeGreaterThan(0);
  });

  test("puts no two cards on top of each other", () => {
    for (const a of drawing.nodes) {
      for (const b of drawing.nodes) {
        if (a === b || a.y !== b.y) continue;
        expect(Math.abs(a.x - b.x)).toBeGreaterThanOrEqual(CARD_WIDTH);
      }
    }
  });

  test("names each family over its lines, in name order", () => {
    expect(
      drawing.labels.filter((l) => l.kind === "family").map((l) => l.text),
    ).toEqual(["Phoenix family", "Redwood family", "No family"]);
  });
});
