import { describe, expect, it } from "vitest";
import {
  addedMarks,
  countMarks,
  isChecked,
} from "../../scripts/check-placeholder-marks.ts";

const mark = "// Placeholder copy, not yet worded by the designer.";

describe("the placeholder mark check", () => {
  it("counts the marks in each spelling", () => {
    expect(countMarks(mark)).toBe(2);
    expect(countMarks("{/* Placeholder\n * wording */}")).toBe(1);
    expect(countMarks("// Worded by\n// the designer")).toBe(1);
    expect(countMarks("const placeholder = 1;")).toBe(0);
  });

  it("fails a file that gains a mark", () => {
    const files = [{ path: "server/a.ts", before: "", after: mark }];
    expect(addedMarks(files)).toEqual(["server/a.ts"]);
  });

  it("passes a file that keeps or loses marks", () => {
    expect(
      addedMarks([
        { path: "server/a.ts", before: mark, after: `${mark}\nconst a = 1;` },
        { path: "server/b.ts", before: mark, after: "" },
      ]),
    ).toEqual([]);
  });

  it("leaves out the system admin area and non-source files", () => {
    expect(isChecked("app/(app)/system/page.tsx")).toBe(false);
    expect(isChecked("server/features/flags.ts")).toBe(false);
    expect(isChecked("DESIGN.md")).toBe(false);
    expect(isChecked("server/search.ts")).toBe(true);
  });
});
