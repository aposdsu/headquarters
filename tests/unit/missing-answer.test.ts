import { describe, expect, it } from "vitest";
import { missingAnswer } from "@/lib/missing-answer";

describe("missingAnswer", () => {
  it("asks to enter a typed field, in the sentence's own case", () => {
    expect(missingAnswer({ name: "Major", kind: "short-text" })).toBe(
      "Enter your major.",
    );
    expect(missingAnswer({ name: "Hometown", kind: "paragraph" })).toBe(
      "Enter your hometown.",
    );
  });

  it("keeps a name that starts with capitals", () => {
    expect(missingAnswer({ name: "SDSU ID", kind: "short-text" })).toBe(
      "Enter your SDSU ID.",
    );
  });

  it("asks to choose a choice or a date", () => {
    expect(missingAnswer({ name: "Shirt size", kind: "choice" })).toBe(
      "Choose your shirt size.",
    );
    expect(missingAnswer({ name: "Graduation date", kind: "date" })).toBe(
      "Choose your graduation date.",
    );
  });

  it("asks for the month and day of a birthday", () => {
    expect(
      missingAnswer({ name: "Birthday", kind: "date", key: "birthday" }),
    ).toBe("Choose the month and day of your birthday.");
  });
});
