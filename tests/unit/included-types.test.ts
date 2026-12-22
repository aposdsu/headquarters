import { describe, expect, it } from "vitest";
import {
  builtOn,
  includedWith,
  listed,
  reachedTypes,
} from "../../lib/included-types";

// Actives build on PNMs; half actives and members on leave build on actives.
const types = [
  { id: "active", plural: "Actives", chain: ["pnm"] },
  { id: "pnm", plural: "PNMs", chain: [] },
  { id: "half", plural: "Half actives", chain: ["active", "pnm"] },
  { id: "leave", plural: "Leave of absence", chain: ["active", "pnm"] },
  { id: "alumni", plural: "Alumni", chain: [] },
];

describe("the account types a chosen one brings with it", () => {
  it("are every type that builds on it, however far down", () => {
    expect(builtOn(types, "pnm")).toEqual([
      "Actives",
      "Half actives",
      "Leave of absence",
    ]);
    expect(builtOn(types, "alumni")).toEqual([]);
  });

  it("say which chosen types bring them", () => {
    const with_ = (chosen: string[], id: string) =>
      includedWith(
        types,
        chosen,
        types.find((t) => t.id === id)!,
      );
    expect(with_(["pnm"], "active")).toEqual(["PNMs"]);
    expect(with_(["pnm", "active"], "half")).toEqual(["Actives", "PNMs"]);
    expect(with_(["half"], "active")).toEqual([]);
    expect(with_(["pnm"], "pnm")).toEqual([]);
  });

  it("come after the chosen ones, even when they were ticked too", () => {
    const reached = {
      chosen: ["PNMs"],
      brought: ["Actives", "Half actives", "Leave of absence"],
    };
    expect(reachedTypes(types, ["pnm"])).toEqual(reached);
    expect(reachedTypes(types, ["active", "pnm"])).toEqual(reached);
    expect(reachedTypes(types, ["alumni"])).toEqual({
      chosen: ["Alumni"],
      brought: [],
    });
  });

  it("are named up to three, then counted", () => {
    expect(listed([])).toBe("");
    expect(listed(["A"])).toBe("A");
    expect(listed(["A", "B", "C"])).toBe("A, B and C");
    expect(listed(["A", "B", "C", "D", "E"])).toBe("A, B, C and 2 more");
  });
});
