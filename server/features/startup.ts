/**
 * The variables production can't run without (docs/setup-accounts.md,
 * section 10). A ticket that makes another one required adds it here.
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
      `HQ won't start in production without ${missing.join(", ")}. See docs/setup-accounts.md, section 10.`,
    );
  }
  if (env.GOOGLE_TEST_URL) {
    throw new Error(
      "GOOGLE_TEST_URL is a test-only setting. HQ won't start with it in production.",
    );
  }
  if (env.APP_SWITCHES) {
    throw new Error(
      "APP_SWITCHES is a test-only setting. HQ won't start with it in production.",
    );
  }
}
