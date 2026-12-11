import { defineConfig, devices } from "@playwright/test";

// The end-to-end suite: every acceptance test in tests/acceptance/, run against
// the production build at phone width and at desktop width (docs/adr/0014).
// Specs import `test` from tests/support/test.ts, which checks every page with axe.

const PORT = 3100;
const baseURL = `http://localhost:${PORT}`;
// A second server with every feature switch off, for the short set of tests
// that check switched-off features are hidden (docs/adr/0013). Those specs
// (*.switches-off.spec.ts) point themselves at it with test.use({ baseURL }),
// so they still run at both widths like every other test.
const OFF_PORT = 3101;
const offURL = `http://localhost:${OFF_PORT}`;
const ci = Boolean(process.env.CI);
// The fake Google that members' calendar connections talk to in these tests
// (#113, tests/acceptance/113-fake-google-server.ts). The app swaps Google's
// addresses for it only when APP_TEST_PAGES=1 (server/google/urls.ts).
const GOOGLE_PORT = 3103;

// Made-up values for the e2e server only; the sign-in helper in
// tests/support/auth.ts signs cookies with the same secret. The database comes
// from DATABASE_URL (CI's throwaway Postgres), never production.
const E2E_ENV = {
  APP_TEST_PAGES: "1",
  BETTER_AUTH_SECRET: "e2e-only-secret-not-used-anywhere-else-0123456789",
  BETTER_AUTH_URL: baseURL,
  // Made-up chapter details for the reading pages (/about, /privacy).
  CHAPTER_NAME: "APO",
  CHAPTER_CONTACT_EMAIL: "contact@example.org",
};
// The app servers' only: test processes (21-project-setup runs `pnpm test`
// inside e2e) must not see these, or its switch and Google tests change.
const SERVER_ENV = {
  // Test-only: every feature switch on, so the suite tests unfinished features.
  APP_SWITCHES: "on",
  GOOGLE_TEST_URL: `http://localhost:${GOOGLE_PORT}`,
  GOOGLE_MEMBERS_CLIENT_ID: "e2e-members-client",
  GOOGLE_MEMBERS_CLIENT_SECRET: "e2e-members-secret",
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
  // Started in order: locally the first one builds, so the second only starts.
  webServer: [
    {
      command: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/acceptance/113-fake-google-server.ts`,
      url: `http://localhost:${GOOGLE_PORT}/__fake/health`,
      env: { PORT: String(GOOGLE_PORT) },
      reuseExistingServer: !ci,
    },
    {
      // CI runs the build command before e2e, so it only starts the server.
      command: ci
        ? `pnpm start --port ${PORT}`
        : `pnpm build && pnpm start --port ${PORT}`,
      url: baseURL,
      env: { ...E2E_ENV, ...SERVER_ENV },
      reuseExistingServer: !ci,
      timeout: 240_000,
    },
    {
      command: `pnpm start --port ${OFF_PORT}`,
      url: offURL,
      env: {
        ...E2E_ENV,
        ...SERVER_ENV,
        BETTER_AUTH_URL: offURL,
        APP_SWITCHES: "off",
      },
      reuseExistingServer: !ci,
      timeout: 240_000,
    },
  ],
});
