import { defineConfig, devices } from "@playwright/test";

// The end-to-end suite: every acceptance test in tests/acceptance/, run against
// the production build at phone width and at desktop width (docs/adr/0014).
// Specs import `test` from tests/support/test.ts, which checks every page with axe.

const PORT = 3100;
const baseURL = `http://localhost:${PORT}`;
const ci = Boolean(process.env.CI);

// Made-up values for the e2e server only; the sign-in helper in
// tests/support/auth.ts signs cookies with the same secret. The database comes
// from DATABASE_URL (CI's throwaway Postgres), never production.
const E2E_ENV = {
  APP_TEST_PAGES: "1",
  BETTER_AUTH_SECRET: "e2e-only-secret-not-used-anywhere-else-0123456789",
  BETTER_AUTH_URL: baseURL,
};
// Set here so the web server and the test workers both inherit them.
Object.assign(process.env, E2E_ENV);

export default defineConfig({
  testDir: "tests/acceptance",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  forbidOnly: ci,
  // No retries: a test that only passes on a second try is a broken test.
  retries: 0,
  reporter: ci ? [["list"], ["github"]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    {
      // DESIGN.md › Breakpoints: phones are designed at 390px.
      name: "phone",
      use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } },
    },
    {
      name: "desktop",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
      },
    },
  ],
  webServer: {
    // CI runs the build command before e2e, so it only starts the server.
    command: ci
      ? `pnpm start --port ${PORT}`
      : `pnpm build && pnpm start --port ${PORT}`,
    url: baseURL,
    reuseExistingServer: !ci,
    timeout: 240_000,
  },
});
