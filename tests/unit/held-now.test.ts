import { expect, it } from "vitest";
import {
  heldNow,
  whatToCheck,
} from "@/app/(app)/(shell)/groups/assign/held-now.ts";

// What Assign positions says when someone else changed a position meanwhile.

it.each([
  [[], "Nobody holds it now."],
  [["Maya Chen"], "Maya Chen holds it now."],
  [["Maya Chen", "Grace Liu"], "Maya Chen and Grace Liu hold it now."],
  [
    ["Maya Chen", "Grace Liu", "Sam Ortiz"],
    "Maya Chen, Grace Liu and Sam Ortiz hold it now.",
  ],
  [
    ["Maya Chen", "Grace Liu", "Sam Ortiz", "Noah Williams"],
    "Maya Chen, Grace Liu and 2 more hold it now.",
  ],
])("names who holds a position now: %j", (names, line) => {
  expect(heldNow(names)).toBe(line);
});

it("links up to three positions to check, and counts more than that", () => {
  const positions = ["Treasurer", "Historian", "Chair", "President"].map(
    (name) => ({ positionId: name.toLowerCase(), name }),
  );
  const text = (n: number) =>
    whatToCheck(positions.slice(0, n))
      .map((p) => (typeof p === "string" ? p : `[${p.name}]`))
      .join("");
  expect(text(1)).toBe(
    "What you chose is still here. Check [Treasurer], then save again.",
  );
  expect(text(2)).toBe(
    "What you chose is still here. Check [Treasurer] and [Historian], then save again.",
  );
  expect(text(3)).toBe(
    "What you chose is still here. Check [Treasurer], [Historian] and [Chair], then save again.",
  );
  expect(text(4)).toBe(
    "What you chose is still here. Check the 4 positions marked below, then save again.",
  );
});
