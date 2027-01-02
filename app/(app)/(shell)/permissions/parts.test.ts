import { describe, expect, it } from "vitest";
import { initialsOf } from "./parts";

describe("initialsOf", () => {
  it("takes the first letter of the first and last words", () => {
    expect(initialsOf("Alex Kim")).toBe("AK");
    expect(initialsOf("Mary Ann Lee")).toBe("ML");
    expect(initialsOf("madonna")).toBe("M");
  });

  it("takes a whole character, never half of one", () => {
    expect(initialsOf("🙂 Sam Lee")).toBe("🙂L");
    expect(initialsOf("Sam 🙂")).toBe("S🙂");
  });
});
