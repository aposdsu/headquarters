// The address check (scripts/check-address.ts) that pnpm lint and CI run.

import { describe, expect, it } from "vitest";
import { findHits, isAllowed } from "../../scripts/check-address.ts";

const word = ["apo", "sdsu"].join("");

describe("isAllowed", () => {
  it("allows docs, the design file, page content, Markdown, test data, .env.example and agency.json", () => {
    for (const file of [
      "README.md",
      "app/notes.md",
      "docs/accounts.md",
      "docs/x.ts",
      "design-file/js/admin.js",
      "content/privacy-notice.md",
      "tests/fixtures/members.json",
      "tests/unit/fixtures/a.ts",
      ".env.example",
      "agency.json",
      "scripts/check-address.ts",
    ]) {
      expect(isAllowed(file), file).toBe(true);
    }
  });

  it("checks app code, scripts, tests and config", () => {
    for (const file of [
      "app/page.tsx",
      "lib/settings.ts",
      "scripts/seed.ts",
      "tests/unit/a.test.ts",
      "tests/acceptance/a.spec.ts",
      "next.config.ts",
      ".env.local",
      "src/docs/a.ts",
    ]) {
      expect(isAllowed(file), file).toBe(false);
    }
  });
});

describe("findHits", () => {
  it("names the file and line of each hit, in any case", () => {
    const text = `const a = 1;\nconst url = "https://app.${word.toUpperCase()}.org";\nconst b = "${word}";\n`;
    expect(findHits("app/x.ts", text)).toEqual([
      `app/x.ts:2: const url = "https://app.${word.toUpperCase()}.org";`,
      `app/x.ts:3: const b = "${word}";`,
    ]);
  });

  it("finds nothing in clean or binary files", () => {
    expect(findHits("app/x.ts", "const a = 1;\n")).toEqual([]);
    expect(findHits("public/x.png", `\0${word}`)).toEqual([]);
  });
});
