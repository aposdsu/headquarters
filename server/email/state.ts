import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { loadGoogleStatus } from "../google/status.ts";
import { cannotBeUsed } from "../google/warning.ts";

type EmailState = "works" | "paused" | "stopped";

const KEPT_MS = 30_000;
let kept: { at: number; state: Promise<EmailState> } | undefined;

/** `emailState` as it was at most half a minute ago, read once for everyone. */
export function recentEmailState(
  read: () => Promise<EmailState>,
): Promise<EmailState> {
  const at = now().getTime();
  if (kept && Math.abs(at - kept.at) < KEPT_MS) return kept.state;
  const state = read();
  kept = { at, state };
  // A read that failed isn't an answer.
  state.catch(() => (kept = undefined));
  return state;
}

/**
 * Whether HQ can send email now: "stopped" until someone fixes the sending
 * account, or "paused" while Gmail takes no more. Without the permission to
 * read its mailbox, the account still sends.
 */
export async function emailState(
  db: Database,
  env: Record<string, string | undefined> = process.env,
): Promise<EmailState> {
  const { state, cantSend } = (await loadGoogleStatus(db, env)).sending;
  if (cannotBeUsed(state) || cantSend) return "stopped";
  return state === "paused" ? "paused" : "works";
}
