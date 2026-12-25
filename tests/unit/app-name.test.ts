// The app's name, typed whole, and the letter mark drawn from it (lib/app-name.ts).

import { describe, expect, it } from "vitest";
import { appNameError, markLetter } from "../../lib/app-name.ts";

describe("markLetter", () => {
  it("is the name's first letter, uppercased", () => {
    expect(markLetter("Chapter App")).toBe("C");
    expect(markLetter("  quill society")).toBe("Q");
  });

  it("shows a digit or a symbol as itself", () => {
    expect(markLetter("4H Club")).toBe("4");
    expect(markLetter("#hq")).toBe("#");
  });

  it("keeps a character made of two code units whole", () => {
    expect(markLetter("𝔸lpha")).toBe("𝔸");
  });

  it("shows A while the name is empty", () => {
    expect(markLetter("   ")).toBe("A");
  });
});

describe("appNameError", () => {
  it("refuses an empty name and one longer than 24 characters", () => {
    expect(appNameError("  ")).toBe("Enter the app's name.");
    expect(appNameError("x".repeat(25))).toBe(
      "Keep the name to 24 characters or fewer, so it fits the menu.",
    );
  });

  it("takes 24 characters, counted without spaces around them", () => {
    expect(appNameError(` ${"x".repeat(24)} `)).toBeNull();
  });
});
