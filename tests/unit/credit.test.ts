import { describe, expect, it } from "vitest";
import { countCredits } from "../../server/credit.ts";

const at = (minute: number) => new Date(Date.UTC(2027, 0, 1, 0, minute));
const hand = (amount: number, minute: number) => ({
  amount,
  fromEvent: false,
  createdAt: at(minute),
});
const event = (amount: number, minute: number) => ({
  amount,
  fromEvent: true,
  createdAt: at(minute),
});

describe("countCredits", () => {
  it("counts everything when there's no cap", () => {
    expect(countCredits([hand(240, 1), hand(180, 2)], null)).toEqual({
      counted: [240, 180],
      total: 420,
    });
  });

  it("counts hand credit up to the cap, in the order it was added", () => {
    // Given out of order: the 3h credit was added after the 4h one.
    expect(countCredits([hand(180, 2), hand(240, 1)], 300)).toEqual({
      counted: [60, 240],
      total: 300,
    });
  });

  it("counts nothing more once the cap is reached", () => {
    expect(countCredits([hand(300, 1), hand(60, 2)], 300).counted).toEqual([
      300, 0,
    ]);
  });

  it("never caps credit from events, and it doesn't use up the cap", () => {
    expect(countCredits([event(600, 1), hand(240, 2)], 300)).toEqual({
      counted: [600, 240],
      total: 840,
    });
  });

  it("lets a later hand credit count once an earlier one is gone", () => {
    expect(countCredits([hand(180, 2)], 300).total).toBe(180);
  });
});
