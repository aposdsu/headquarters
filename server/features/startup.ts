/**
 * Refuses to start HQ in production with a test-only setting, such as
 * APP_SWITCHES (every switch on or off, for CI). Called from instrumentation.ts.
 */
export function checkTestSettings(
  env: Record<string, string | undefined>,
): void {
  if (env.VERCEL_ENV === "production" && env.APP_SWITCHES) {
    throw new Error(
      "APP_SWITCHES is a test-only setting. HQ won't start with it in production.",
    );
  }
}
