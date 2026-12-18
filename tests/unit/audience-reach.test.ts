import { describe, expect, it } from "vitest";
import { outsideWhoCanSee, type Reach, typeChain } from "@/lib/audience";

const none = { accountTypeIds: [], groupIds: [], positionIds: [] };
const types = (...ids: string[]) => ({ ...none, accountTypeIds: ids });

// pnm <- active <- senior: each builds on the one before it.
const reach = (members: Record<string, string[]> = {}): Reach => ({
  members: new Map(Object.entries(members).map(([k, v]) => [k, new Set(v)])),
  groupOf: new Map(),
  buildsOn: new Map([
    ["active", "pnm"],
    ["senior", "active"],
  ]),
});

describe("typeChain", () => {
  it("walks every type a type builds on, nearest first", () => {
    expect(typeChain(reach().buildsOn, "senior")).toEqual([
      "senior",
      "active",
      "pnm",
    ]);
    expect(typeChain(reach().buildsOn, "pnm")).toEqual(["pnm"]);
  });

  it("stops at a loop", () => {
    const loop = new Map([
      ["a", "b"],
      ["b", "a"],
    ]);
    expect(typeChain(loop, "a")).toEqual(["a", "b"]);
  });
});

describe("outsideWhoCanSee", () => {
  it("keeps a type that builds on one who can see it inside, even before anyone has it", () => {
    expect(outsideWhoCanSee(reach(), types("pnm"), types("senior"))).toEqual(
      [],
    );
  });

  it("puts a type below the one who can see it outside when it reaches people who can't", () => {
    // Choosing PNMs reaches Actives too, but Actives reach no PNMs.
    const r = reach({
      "account-type:pnm": ["p", "a"],
      "account-type:active": ["a"],
    });
    expect(outsideWhoCanSee(r, types("active"), types("pnm"))).toEqual([
      "account-type:pnm",
    ]);
  });
});
