import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { loadGoogleStatus, type AccountStatus } from "../google/status.ts";
import { cannotWork, notSetUp } from "../google/warning.ts";

export type EmailState = "works" | "paused" | "stopped";

const KEPT_MS = 30_000;

/** A state as it was at most half a minute ago, read once for everyone. */
function recent() {
  let kept: { at: number; state: Promise<EmailState> } | undefined;
  return (read: () => Promise<EmailState>): Promise<EmailState> => {
    const at = now().getTime();
    if (kept && Math.abs(at - kept.at) < KEPT_MS) return kept.state;
    const state = read();
    kept = { at, state };
    // A read that failed isn't an answer.
    state.catch(() => (kept = undefined));
    return state;
  };
}
export const recentEmailState = recent();
export const recentSendingState = recent();

/**
 * Whether HQ can send email now: "stopped" until someone fixes the sending
 * account, or "paused" while Gmail takes no more. Without the permission to
 * read its mailbox, the account still sends.
 */
export async function emailState(
  db: Database,
  env: Record<string, string | undefined> = process.env,
): Promise<EmailState> {
  return stateOf((await loadGoogleStatus(db, env)).sending);
}

/**
 * The same for someone who has just sent something, or waits for it to go: a
 * sending account that isn't set up yet is stopped too.
 */
export async function sendingState(
  db: Database,
  env: Record<string, string | undefined> = process.env,
): Promise<EmailState> {
  const { sending } = await loadGoogleStatus(db, env);
  return notSetUp(sending) ? "stopped" : stateOf(sending);
}

function stateOf(sending: AccountStatus): EmailState {
  if (cannotWork(sending)) return "stopped";
  return sending.state === "paused" ? "paused" : "works";
}
