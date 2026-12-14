import { describe, expect, it } from "vitest";
import { checkNewPassword } from "@/lib/new-password";

describe("checkNewPassword", () => {
  it("passes a long enough password typed twice", () => {
    expect(
      checkNewPassword({ password: "12345678", confirm: "12345678" }),
    ).toEqual({});
  });

  it("asks for 8 characters, and for the two to match", () => {
    expect(checkNewPassword({ password: "short", confirm: "short" })).toEqual({
      password: "Use at least 8 characters.",
    });
    expect(
      checkNewPassword({ password: "long-enough", confirm: "different" }),
    ).toEqual({ confirm: "The two passwords don't match." });
    expect(
      checkNewPassword(
        { password: "long-enough", confirm: "different" },
        "The new passwords don't match.",
      ),
    ).toEqual({ confirm: "The new passwords don't match." });
  });

  it("refuses more than Better Auth's 128 characters", () => {
    const long = "x".repeat(129);
    expect(
      checkNewPassword({ password: long, confirm: long }).password,
    ).toBeDefined();
  });
});
