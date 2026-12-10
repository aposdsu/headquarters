// Acceptance tests for ticket #22 (component screenshot tests), criterion 3:
// the test-only page is not found in production. Light on purpose: it reads
// one file and calls the proxy's gate, no database and no server.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { featureGate } from "../../server/features/gate.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const noDatabase = () => {
  throw new Error("the gate must not read the database for a test page");
};
const original = process.env.APP_TEST_PAGES;
afterEach(() => {
  if (original === undefined) delete process.env.APP_TEST_PAGES;
  else process.env.APP_TEST_PAGES = original;
});

describe("Component screenshots: the test-only page in production", () => {
  it("Confirm the proxy answers not found for /test/components in production, and lets it through in CI", async () => {
    delete process.env.APP_TEST_PAGES;
    expect(
      await featureGate("/test/components", new Headers(), noDatabase),
    ).toBe("not-found");
    process.env.APP_TEST_PAGES = "1";
    expect(
      await featureGate("/test/components", new Headers(), noDatabase),
    ).toBe("pass");
  });

  it("Confirm the page itself answers not found unless APP_TEST_PAGES is 1, even if the proxy is bypassed", () => {
    const file = join(root, "app", "test", "components", "page.tsx");
    expect(existsSync(file), "app/test/components/page.tsx exists").toBe(true);
    const src = readFileSync(file, "utf8");
    expect(src).toMatch(/await\s+connection\(\)/);
    expect(src).toMatch(/process\.env\.APP_TEST_PAGES\s*!==\s*"1"/);
    expect(src).toMatch(/notFound\(\)/);
  });
});
