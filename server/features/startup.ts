/**
 * The variables production can't run without: the database addresses, the
 * sign-in secret and address, the Neon key and project for the hours alert,
 * and the QStash keys for background jobs. Add a name here when production
 * starts to depend on another one.
 */
const REQUIRED_IN_PRODUCTION = [
  "DATABASE_URL",
  "DATABASE_URL_UNPOOLED",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "NEON_API_KEY",
  "NEON_PROJECT_ID",
  "QSTASH_URL",
  "QSTASH_TOKEN",
  "QSTASH_CURRENT_SIGNING_KEY",
  "QSTASH_NEXT_SIGNING_KEY",
] as const;

/**
 * Refuses to start HQ in production when a required variable is missing, or
 * with a test-only setting such as APP_SWITCHES (every switch on or off, for
 * CI). Names only, never values. Called from instrumentation.ts.
 */
export function checkTestSettings(
  env: Record<string, string | undefined>,
): void {
  if (env.VERCEL_ENV !== "production") return;
  const missing = REQUIRED_IN_PRODUCTION.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(
      `HQ won't start in production without ${missing.join(", ")}. Set each one under Settings › Environment Variables for the Production environment in Vercel, then redeploy.`,
    );
  }
  if (env.GOOGLE_TEST_URL) {
    throw new Error(
      "GOOGLE_TEST_URL is a test-only setting. HQ won't start with it in production.",
    );
  }
  if (env.GITHUB_TEST_URL) {
    throw new Error(
      "GITHUB_TEST_URL is a test-only setting. HQ won't start with it in production.",
    );
  }
  if (env.R2_TEST_URL) {
    throw new Error(
      "R2_TEST_URL is a test-only setting. HQ won't start with it in production.",
    );
  }
  if (env.LINK_TEST_ADDRESS) {
    throw new Error(
      "LINK_TEST_ADDRESS is a test-only setting. HQ won't start with it in production.",
    );
  }
  if (env.APP_TEST_PAGES) {
    throw new Error(
      "APP_TEST_PAGES is a test-only setting. HQ won't start with it in production.",
    );
  }
  if (env.APP_SWITCHES) {
    throw new Error(
      "APP_SWITCHES is a test-only setting. HQ won't start with it in production.",
    );
  }
}
