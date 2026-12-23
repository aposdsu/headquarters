import { expect, it } from "vitest";
import { keptHeight } from "@/app/(app)/(shell)/setup/kept-height.ts";

it("keeps the height a box had, and no place for one that wasn't there", () => {
  expect(keptHeight("148")).toBe(148);
  expect(keptHeight("0")).toBe(0);
  expect(keptHeight(undefined)).toBe(0);
});

it("ignores a cookie that isn't a height", () => {
  for (const cookie of ["", "tall", "-20", "12.5", "999999", "148px"]) {
    expect(keptHeight(cookie)).toBe(0);
  }
});
