import { describe, expect, it } from "vitest";
import {
  bringsOthers,
  builtOn,
  includedWith,
  listed,
  pickedTypes,
  reachedLine,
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

  it("come after everything chosen, even when they were ticked too", () => {
    const line = "PNMs, Actives, Half actives and 1 more";
    expect(reachedLine(types, ["pnm"])).toBe(line);
    expect(reachedLine(types, ["active", "pnm"])).toBe(line);
    expect(reachedLine(types, ["alumni"])).toBe("Alumni");
    expect(reachedLine(types, ["half", "alumni"], [{ name: "Service" }])).toBe(
      "Half actives, Alumni, Service",
    );
    expect(reachedLine(types, ["pnm"], [{ name: "Executive Board" }])).toBe(
      "PNMs, Executive Board, Actives and 2 more",
    );
    expect(reachedLine(types, [])).toBe("");
  });

  it("leave out a type deleted since, unless it was chosen", () => {
    const since = types.map((t) => ({ ...t, deleted: t.id === "half" }));
    expect(reachedLine(since, ["pnm"])).toBe("PNMs, Actives, Leave of absence");
    expect(reachedLine(since, ["half"])).toBe("Half actives");
    expect(reachedLine(since, ["active", "half"])).toBe(
      "Actives, Half actives, Leave of absence",
    );
  });

  it("sit beside positions, which say their group when two share a name", () => {
    const president = (group: string) => ({ name: "President", group });
    expect(reachedLine(types, [], [president("Executive Board")])).toBe(
      "President",
    );
    expect(
      reachedLine(
        types,
        ["alumni"],
        [president("Executive Board"), president("Service")],
      ),
    ).toBe("Alumni, President (Executive Board), President (Service)");
    // A group has nothing more to add, so only the position does.
    expect(
      reachedLine(types, [], [{ name: "President" }, president("Service")]),
    ).toBe("President, President (Service)");
  });

  it("are said by a picker, and locked once another choice brings them", () => {
    const counted = types.map((t) => ({ ...t, count: 2 }));
    const options = [
      { id: "active", detail: "" },
      { id: "alumni", detail: "" },
      { id: "service", detail: "Group · 6 members" },
    ];
    const [active, alumni, service] = pickedTypes(options, counted, ["pnm"]);
    expect(active).toMatchObject({
      detail: "Account type · 2 members",
      found: "2 members · includes Half actives and 1 more",
      note: "Includes Half actives and Leave of absence",
      included: "Included with PNMs",
    });
    expect(alumni).toMatchObject({ found: "2 members" });
    expect(alumni!.included).toBeUndefined();
    expect(service).toEqual(options[2]);
    expect(bringsOthers(types, ["pnm"])).toBe(true);
    expect(bringsOthers(types, ["alumni"])).toBe(false);
  });

  it("are named up to three, then counted", () => {
    expect(listed([])).toBe("");
    expect(listed(["A"])).toBe("A");
    expect(listed(["A", "B", "C"])).toBe("A, B and C");
    expect(listed(["A", "B", "C", "D", "E"])).toBe("A, B, C and 2 more");
  });
});
