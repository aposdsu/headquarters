import { isLive } from "./lib/posthog.ts";
import {
  createErrorClient,
  createOnRequestError,
  watchBackgroundFailures,
} from "./server/errors.ts";
import { checkTestSettings } from "./server/features/startup.ts";
import { cleanConsole } from "./server/log.ts";

const errors = createErrorClient(process.env);

// Runs once when a server starts, before it handles requests.
export async function register() {
  checkTestSettings(process.env);
  // Imported here, because they need Node and this file is also built for the
  // edge, which has none.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { setUpMocks } = await import("./server/mocks/set-up.ts");
    await setUpMocks();
  }
  if (process.env.NODE_ENV === "production") cleanConsole();
  if (process.env.NEXT_RUNTIME === "nodejs" && isLive(process.env)) {
    const { reportGoogleAccounts } =
      await import("./server/google/report-setup.ts");
    reportGoogleAccounts(process.env, errors);
    watchBackgroundFailures(errors);
  }
}

// Errors in pages, form actions and route handlers.
export const onRequestError = createOnRequestError({
  client: errors,
  env: process.env,
});
