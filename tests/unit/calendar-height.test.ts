import { describe, expect, it } from "vitest";
import { fillHeight } from "@/lib/calendar-height.ts";

describe("the calendar's height", () => {
  it("fills what's left on the screen at normal text size, even in a short window", () => {
    expect(
      fillHeight({ left: 580, aboveView: 40, rem: 16, phone: false }),
    ).toBe(580);
    expect(
      fillHeight({ left: 300, aboveView: 40, rem: 16, phone: false }),
    ).toBe(300);
  });

  it("keeps room for a week when a large toolbar takes the height", () => {
    // A 1024 by 800 window at 200%: the toolbar takes 366 of the 375 left.
    const height = fillHeight({
      left: 375,
      aboveView: 366,
      rem: 32,
      phone: false,
    });
    expect(height - 366).toBe(224);
  });

  it("never makes a phone's page scroll for it", () => {
    expect(
      fillHeight({ left: 300, aboveView: 150, rem: 32, phone: true }),
    ).toBe(300);
  });
});
