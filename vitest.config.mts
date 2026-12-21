import { execFileSync } from "node:child_process";
import { totalmem } from "node:os";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The tests read the lists built by `pnpm lists`, which `pnpm test` runs first.
// Run any other way with one missing or out of date, Vitest stops here, saying
// so.
execFileSync(
  process.execPath,
  [
    "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
    "scripts/lists.ts",
    "--check",
  ],
  { cwd: fileURLToPath(new URL(".", import.meta.url)), stdio: "inherit" },
);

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
