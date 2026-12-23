import { describe, expect, it } from "vitest";
import { samePlain } from "@/lib/plain-text";

describe("samePlain", () => {
  it("ignores the order of keys, however deep", () => {
    expect(
      samePlain(
        { filters: [{ column: "name", value: ["A"] }], sort: null },
        { sort: null, filters: [{ value: ["A"], column: "name" }] },
      ),
    ).toBe(true);
  });

  it("notices another value, another order in a list, and a missing key", () => {
    expect(samePlain({ a: 1 }, { a: 2 })).toBe(false);
    expect(samePlain(["a", "b"], ["b", "a"])).toBe(false);
    expect(samePlain({ a: null }, {})).toBe(false);
  });
});
