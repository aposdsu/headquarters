import { describe, expect, it } from "vitest";
import { localPath, maskEmail } from "@/lib/sign-in";

describe("localPath", () => {
  it("keeps a page on this site, with its query", () => {
    expect(localPath("/events")).toBe("/events");
    expect(localPath("/events?view=week&date=2027-03-14")).toBe(
      "/events?view=week&date=2027-03-14",
    );
  });

  it("sends anything else home, so sign-in never opens another site", () => {
    for (const next of [
      null,
      "",
      "events",
      "//evil.example/x",
      "/\\evil.example",
      "https://evil.example/",
      "javascript:alert(1)",
      "/%2F%2Fevil.example",
      // Dot segments that the URL parser turns into "//evil.example".
      "/.//evil.example",
      "/a/..//evil.example",
      "/%2e//evil.example",
    ]) {
      expect(localPath(next), String(next)).toMatch(/^\/(?!\/)/);
      expect(localPath(next), String(next)).not.toMatch(/^\/\//);
      expect(new URL(localPath(next), "https://app.test").origin).toBe(
        "https://app.test",
      );
    }
    expect(localPath("//evil.example/x")).toBe("/");
  });
});

describe("localPath, for what isn't an address", () => {
  it.each(["//", "///", "/\t/", "/\n/", "//?a=b", "//#", "// ", "//["])(
    "goes home for %j",
    (next) => {
      expect(localPath(next)).toBe("/");
    },
  );
});

describe("maskEmail", () => {
  it("shows the first letter and the domain", () => {
    expect(maskEmail("jordan.lee@example.edu")).toBe("j•••••@example.edu");
    expect(maskEmail("A@x.org")).toBe("A•••••@x.org");
  });
});
