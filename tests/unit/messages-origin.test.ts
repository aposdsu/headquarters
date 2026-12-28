import { describe, expect, it } from "vitest";
import { signInOrigin } from "@/server/messages/origin.ts";

describe("the address a messages sign-in names as HQ's own", () => {
  it("is the app's own address where one is set", () => {
    expect(
      signInOrigin({
        BETTER_AUTH_URL: "https://app.example.test/",
        VERCEL_ENV: "production",
        VERCEL_URL: "ignored.vercel.app",
      }),
    ).toBe("https://app.example.test");
  });

  it("is a preview's own address when none is set, since its pages open there", () => {
    expect(
      signInOrigin({
        VERCEL_ENV: "preview",
        VERCEL_URL: "made-up-1.vercel.app",
      }),
    ).toBe("https://made-up-1.vercel.app");
  });

  it("falls back to the local address on a developer's computer", () => {
    expect(signInOrigin({})).toBe("http://localhost:3000");
  });

  it("does not take an address from Vercel's variables outside a preview", () => {
    expect(
      signInOrigin({ VERCEL_ENV: "production", VERCEL_URL: "x.vercel.app" }),
    ).toBe("http://localhost:3000");
  });
});

describe("a preview with no deployment address", () => {
  it("falls back to the local address", () => {
    expect(signInOrigin({ VERCEL_ENV: "preview" })).toBe(
      "http://localhost:3000",
    );
  });
});
