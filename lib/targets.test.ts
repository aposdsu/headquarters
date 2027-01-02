import { describe, expect, it } from "vitest";
import { readCredit } from "@/lib/targets";

describe("readCredit", () => {
  it("reads a count above zero up to 100,000", () => {
    expect(readCredit("count", "6")).toBe(6);
    expect(readCredit("count", " 100000 ")).toBe(100_000);
  });

  it.each(["0", "-1", "1.5", "200000", "100001", "", "six"])(
    "refuses the count %j",
    (typed) => {
      expect(readCredit("count", typed)).toBeNull();
    },
  );

  it("reads hours as a length of time and refuses nothing or zero", () => {
    expect(readCredit("hours", "1:30")).toBe(90);
    expect(readCredit("hours", "0")).toBeNull();
    expect(readCredit("hours", "soon")).toBeNull();
  });
});
