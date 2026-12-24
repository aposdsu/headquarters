import { isLive } from "./lib/posthog.ts";
import {
  createErrorClient,
  createOnRequestError,
  watchBackgroundFailures,
} from "./server/errors.ts";
import {
  checkTestSettings,
  reportGoogleAccounts,
} from "./server/features/startup.ts";
import { cleanConsole } from "./server/log.ts";
import { setUpMocks } from "./server/mocks/set-up.ts";

const errors = createErrorClient(process.env);

// Runs once when a server starts, before it handles requests.
export async function register() {
  checkTestSettings(process.env);
  if (process.env.NEXT_RUNTIME === "nodejs") await setUpMocks();
  if (process.env.NODE_ENV === "production") cleanConsole();
  if (process.env.NEXT_RUNTIME === "nodejs" && isLive(process.env)) {
    reportGoogleAccounts(process.env, errors);
    watchBackgroundFailures(errors);
  }
}

// Errors in pages, form actions and route handlers.
export const onRequestError = createOnRequestError({
  client: errors,
  env: process.env,
});
