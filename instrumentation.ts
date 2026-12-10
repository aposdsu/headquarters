import { isLive } from "./lib/posthog.ts";
import {
  createErrorClient,
  createOnRequestError,
  watchBackgroundFailures,
} from "./server/errors.ts";
import { checkTestSettings } from "./server/features/startup.ts";

const errors = createErrorClient(process.env);

// Runs once when a server starts, before it handles requests.
export function register() {
  checkTestSettings(process.env);
  if (process.env.NEXT_RUNTIME === "nodejs" && isLive(process.env)) {
    watchBackgroundFailures(errors);
  }
}

// Errors in pages, form actions and route handlers (docs/adr/0015).
export const onRequestError = createOnRequestError({
  client: errors,
  env: process.env,
});
