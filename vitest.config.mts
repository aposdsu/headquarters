import { execFileSync } from "node:child_process";
import { totalmem } from "node:os";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { requireLocalDatabase } from "./tests/support/local-database.ts";

requireLocalDatabase();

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
    // Four files at a time on CI's 16 GB runners: a sixth faster than two on the
    // slowest files, with over 2 GB to spare. Elsewhere, one below 12 GB (an
    // 8 GB laptop also running the e2e server and browsers runs out otherwise)
    // and two above it.
    maxWorkers: process.env.CI ? 4 : totalmem() < 12 * 2 ** 30 ? 1 : 2,
    // As in playwright.config.ts: none on a pull request, where a test that
    // only passes on a second try should show, and one in the merge queue, so it
    // doesn't send every queued pull request back to the start. Vitest lists
    // the ones it retried in the job's summary.
    retry: process.env.GITHUB_EVENT_NAME === "merge_group" ? 1 : 0,
    include: [
      // Unit tests sit next to the code they test, or in tests/unit until
      // they're moved there. Playwright's *.spec.ts never match.
      "{app,components,lib,server}/**/*.test.{ts,tsx}",
      "tests/unit/**/*.test.{ts,tsx}",
      "tests/integration/**/*.test.ts",
      // Acceptance criteria with no screen (Playwright runs *.spec.ts).
      "tests/acceptance/**/*.test.ts",
    ],
  },
});
