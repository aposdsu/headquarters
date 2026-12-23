import { expect, it } from "vitest";
import { findCause, type Result } from "@/scripts/nightly-cause.ts";

// Finding the landing that broke a spec, by running it on the ones since the
// last good night.

const NIGHT = "before";
const LANDINGS = ["a", "b", "c", "d", "e", "f", "g", "h"];

/** A spec that fails from `broken` on, and landings that don't build. */
function history(broken: string, unbuilt: string[] = []) {
  const tried: string[] = [];
  const run = (commit: string): Result => {
    tried.push(commit);
    if (unbuilt.includes(commit)) return "can't tell";
    return commit !== NIGHT && commit >= broken ? "fails" : "passes";
  };
  return { tried, run };
}

it.each(LANDINGS)("finds the landing that broke it: %s", (broken) => {
  const { tried, run } = history(broken);
  expect(findCause(NIGHT, LANDINGS, run)).toEqual({
    kind: "landing",
    commit: broken,
  });
  // Halving what's left: both ends, then at most three of the eight.
  expect(tried.length).toBeLessThanOrEqual(5);
  expect(new Set(tried).size).toBe(tried.length);
});

it("passes over a landing that doesn't build, and names it when it may be the cause", () => {
  expect(findCause(NIGHT, LANDINGS, history("f", ["d"]).run)).toEqual({
    kind: "landing",
    commit: "f",
  });
  expect(findCause(NIGHT, LANDINGS, history("f", ["e", "d"]).run)).toEqual({
    kind: "landing",
    commit: "f",
    between: ["d", "e"],
  });
});

it("blames no landing when the spec passes by itself, or failed before them", () => {
  expect(findCause(NIGHT, LANDINGS, () => "passes")).toEqual({
    kind: "passes alone",
  });
  expect(findCause(NIGHT, LANDINGS, () => "fails")).toEqual({
    kind: "failed before",
  });
  expect(findCause(NIGHT, LANDINGS, () => "can't tell")).toEqual({
    kind: "can't tell",
  });
  expect(findCause(NIGHT, [], () => "fails")).toEqual({ kind: "can't tell" });
});
