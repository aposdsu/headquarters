import { defineConfig, devices } from "@playwright/test";
import { requireLocalDatabase } from "./tests/support/local-database";
import { SCREENSHOTS_PORT as PORT } from "./tests/support/ports";

// Component screenshot tests: each example on the test-only
// page /test/components, at phone width in light and dark mode, compared with
// the pictures saved next to the specs. A config of its own, because every
// test in playwright.config.ts runs at both phone and desktop width.

requireLocalDatabase();

const baseURL = `http://localhost:${PORT}`;
const ci = Boolean(process.env.CI);
const linux = process.platform === "linux";
// The list reporter doesn't show why a test skipped, so say it once (workers
// load this file too, with TEST_WORKER_INDEX set).
if (!linux && !process.env.TEST_WORKER_INDEX) {
  console.log("Screenshots only run in CI on Linux, so they're skipped here.");
}

export default defineConfig({
  testDir: "tests/screenshots",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  forbidOnly: ci,
  retries: 0,
  reporter: ci ? [["list"], ["github"]] : "list",
  expect: { toHaveScreenshot: { animations: "disabled", caret: "hide" } },
  use: {
    baseURL,
    // Phones are designed at 390px wide.
    ...devices["Pixel 7"],
    viewport: { width: 390, height: 844 },
  },
  projects: [
    { name: "light", use: { colorScheme: "light" } },
    { name: "dark", use: { colorScheme: "dark" } },
  ],
  // Off Linux every test skips (tests/screenshots/test.ts), so no server.
  webServer: linux
    ? {
        // CI runs the build command before this, so it only starts the server.
        command: ci
          ? `pnpm start --port ${PORT}`
          : `pnpm build && pnpm start --port ${PORT}`,
        url: baseURL,
        env: {
          APP_TEST_PAGES: "1",
          // Empty when they aren't set, or Next would take the shared
          // development database's from .env.local.
          DATABASE_URL: process.env.DATABASE_URL ?? "",
          DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED ?? "",
        },
        // Never one already running: there's no telling which database it's on.
        reuseExistingServer: false,
        timeout: 240_000,
      }
    : undefined,
});
