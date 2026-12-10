import { totalmem } from "node:os";
import { defineConfig } from "vitest/config";

// Unit and integration tests. End-to-end tests are Playwright's (playwright.config.ts).
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    // Each PGlite database takes a few seconds to start and migrate.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Each PGlite database is a Postgres in WebAssembly with its own memory.
    // One file at a time below 12 GB (an 8 GB laptop also running the e2e
    // server and browsers runs out otherwise), two on CI's 16 GB runners.
    maxWorkers: totalmem() < 12 * 2 ** 30 ? 1 : 2,
    include: [
      "tests/unit/**/*.test.ts",
      "tests/integration/**/*.test.ts",
      // Acceptance criteria with no screen (Playwright runs *.spec.ts).
      "tests/acceptance/**/*.test.ts",
    ],
  },
});
