import { expect, it } from "vitest";
import { findCause, type Result } from "@/scripts/nightly-cause.ts";

// Finding the landing that broke a spec, by running it on the ones since the
// last good night.

const NIGHT = "before";
const LANDINGS = ["a", "b", "c", "d", "e", "f", "g", "h"];

/** A spec that fails from `broken` on, and landings that don't build. */
function history(broken: string, unbuilt: string[] = []) {
  const tried: string[] = [];
  const run = async (commit: string): Promise<Result> => {
    tried.push(commit);
    if (unbuilt.includes(commit)) return "can't tell";
    return commit !== NIGHT && commit >= broken ? "fails" : "passes";
  };
  return { tried, run };
}

it.each(LANDINGS)("finds the landing that broke it: %s", async (broken) => {
  const { tried, run } = history(broken);
  expect(await findCause(NIGHT, LANDINGS, run)).toEqual({
    kind: "landing",
    commit: broken,
  });
  // Halving what's left: both ends, then at most three of the eight.
  expect(tried.length).toBeLessThanOrEqual(5);
  expect(new Set(tried).size).toBe(tried.length);
});

it("passes over a landing that doesn't build, and names it when it may be the cause", async () => {
  expect(await findCause(NIGHT, LANDINGS, history("f", ["d"]).run)).toEqual({
    kind: "landing",
    commit: "f",
  });
  expect(
    await findCause(NIGHT, LANDINGS, history("f", ["e", "d"]).run),
  ).toEqual({
    kind: "landing",
    commit: "f",
    between: ["d", "e"],
  });
});

it("blames no landing when the spec passes by itself, or failed before them", async () => {
  const always = (result: Result) => async () => result;
  expect(await findCause(NIGHT, LANDINGS, always("passes"))).toEqual({
    kind: "passes alone",
  });
  expect(await findCause(NIGHT, LANDINGS, always("fails"))).toEqual({
    kind: "failed before",
  });
  expect(await findCause(NIGHT, LANDINGS, always("can't tell"))).toEqual({
    kind: "can't tell",
  });
});

it("tries the last good night's own code when nothing has landed since", async () => {
  const tried: string[] = [];
  const run = async (commit: string): Promise<Result> => {
    tried.push(commit);
    return "fails";
  };
  // The same code passed then, so the date or something outside changed.
  expect(await findCause(NIGHT, [], run)).toEqual({ kind: "failed before" });
  expect(tried).toEqual([NIGHT]);
});
