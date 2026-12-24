import { defineConfig, devices } from "@playwright/test";
import { requireLocalDatabase } from "./tests/support/local-database";

// The check every version passes on the dev site before it goes live: its
// database is changed, and each kind of person can sign in and open their pages.
// With DEV_SITE_URL it runs against that build. Without it, as CI runs it, it
// starts this copy as if it were the dev site, on a database of its own beside
// the throwaway one, so a change that would stop the check is noticed before it
// lands.

const devSite = process.env.DEV_SITE_URL;
if (!devSite) requireLocalDatabase();
const PORT = 3109;
const baseURL = devSite ?? `http://localhost:${PORT}`;
const ci = Boolean(process.env.CI);
const SITE = {
  // What Vercel sets for a build of main that isn't the live site.
  VERCEL_ENV: "preview",
  VERCEL_GIT_COMMIT_REF: "main",
  BETTER_AUTH_SECRET: "check-only-secret-not-used-anywhere-else-01234",
  BETTER_AUTH_URL: baseURL,
};
// A test signs the system admin in itself, which takes the server's own
// database and secret.
if (!devSite) Object.assign(process.env, SITE);

export default defineConfig({
  testDir: "tests/dev-site",
  testMatch: "**/*.spec.ts",
  // They invite people and connect accounts, which the dev site would keep.
  testIgnore: devSite ? "**/*mocks.spec.ts" : [],
  forbidOnly: ci,
  // One at a time, and tried again once: a dropped connection isn't a reason to
  // hold a version back.
  workers: 1,
  retries: devSite ? 1 : 0,
  timeout: 180_000,
  reporter: ci ? [["list"], ["github"]] : "list",
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 1280, height: 800 },
    baseURL,
    // Without these a step that never ends uses up the whole test, and the
    // failure doesn't say which step it was.
    actionTimeout: 15_000,
    navigationTimeout: 45_000,
    // Never a trace or a video: the repository is public, and they would hold
    // the cookie that opens the dev site.
    trace: "off",
  },
  webServer: devSite
    ? undefined
    : {
        command: `pnpm db:migrate && pnpm start --port ${PORT}`,
        url: `${baseURL}/health`,
        env: {
          ...SITE,
          VERCEL_URL: `localhost:${PORT}`,
          // Empty when they aren't set, or Next would take the shared
          // development database's from .env.local.
          DATABASE_URL: process.env.DATABASE_URL ?? "",
          DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED ?? "",
        },
        reuseExistingServer: false,
        timeout: 240_000,
      },
});
