import { describe, expect, it } from "vitest";
import { gestureOf, settleMs, speedAt, stepFor } from "@/lib/swipe.ts";

describe("what a touch is", () => {
  it.each([
    [9, 0, "tap"],
    [6, 6, "tap"],
    [10, 0, "swipe"],
    [-30, 20, "swipe"],
    [30, 21, "scroll"],
    [0, 40, "scroll"],
  ])("%i along and %i across is a %s", (along, across, is) => {
    expect(gestureOf(along, across)).toBe(is);
  });
});

describe("the speed as a finger lets go", () => {
  it("is that of the last tenth of a second", () => {
    const samples = [
      { at: 0, offset: 0 },
      { at: 500, offset: -200 },
      { at: 550, offset: -150 },
    ];
    expect(speedAt(samples, 550)).toBe(1);
  });

  it("is since the move before when a busy phone reports only one in that time", () => {
    const samples = [
      { at: 0, offset: 0 },
      { at: 60, offset: -60 },
    ];
    expect(speedAt(samples, 120)).toBe(-1);
  });

  it("is nothing after holding still", () => {
    const samples = [
      { at: 0, offset: 0 },
      { at: 50, offset: -100 },
    ];
    expect(speedAt(samples, 300)).toBe(0);
  });
});

describe("where letting go ends", () => {
  it.each([
    ["a flick toward the next", -30, -0.4, 1],
    ["a flick toward the previous", 30, 0.4, -1],
    ["a flick too short to mean it", -24, -2, 0],
    ["a slow drag past half", -201, 0, 1],
    ["a slow drag to half", -200, 0, 0],
    ["a flick back from past half", -300, 0.4, 0],
    ["no movement", 0, 0, 0],
  ])("%s", (_, offset, speed, step) => {
    expect(stepFor(offset, 400, speed)).toBe(step);
  });
});

it("settles sooner after a harder flick, in 300ms at most", () => {
  expect(settleMs(300, 0, true)).toBe(250);
  expect(settleMs(300, 0.4, true)).toBe(300);
  expect(settleMs(100, 2, true)).toBe(200);
  expect(settleMs(300, 20, true)).toBe(120);
  expect(settleMs(300, 1, false)).toBe(200);
});
