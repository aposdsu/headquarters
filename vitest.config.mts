import { defineConfig } from "vitest/config";

// Unit and integration tests. End-to-end tests are Playwright's (playwright.config.ts).
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    // Each PGlite database takes a few seconds to start and migrate.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    include: [
      "tests/unit/**/*.test.ts",
      "tests/integration/**/*.test.ts",
      // Acceptance criteria with no screen (Playwright runs *.spec.ts).
      "tests/acceptance/**/*.test.ts",
    ],
  },
});
