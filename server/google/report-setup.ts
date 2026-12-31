import type { ErrorClient } from "../errors.ts";
import { logError } from "../log.ts";
import {
  accountProblem,
  GOOGLE_ACCOUNT_IDS,
  GOOGLE_ACCOUNTS,
} from "./accounts.ts";

type Env = Record<string, string | undefined>;

/**
 * Says what's wrong with how HQ's own Google accounts are set when the live
 * site starts, which it does all the same: without them email, calendar changes
 * and uploads wait, and everything else works. One that was never set only goes
 * in the log. A value that can't be right is a mistake someone just made, so it
 * goes to whoever looks after HQ. Names only, never values.
 */
export function reportGoogleAccounts(env: Env, errors: ErrorClient): void {
  for (const account of GOOGLE_ACCOUNT_IDS) {
    const problem = accountProblem(account, env);
    if (!problem) continue;
    logError(
      "One of the app's Google accounts can't be used",
      new Error(problem),
    );
    if (env[GOOGLE_ACCOUNTS[account].setting]) {
      errors.captureException(new Error(problem));
    }
  }
}
