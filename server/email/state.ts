import { eq } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { googleConnections } from "../db/schema.ts";
import { loadGoogleStatus } from "../google/status.ts";
import { cannotBeUsed } from "../google/warning.ts";
import { stopsOf } from "../stopped.ts";

const SEND = "https://www.googleapis.com/auth/gmail.send";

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
  const { state } = (await loadGoogleStatus(db, env)).sending;
  if (cannotBeUsed(state)) return "stopped";
  const [row] = await db
    .select({ scopes: googleConnections.scopes })
    .from(googleConnections)
    .where(eq(googleConnections.account, "sending"));
  const maySend = !row || row.scopes.length === 0 || row.scopes.includes(SEND);
  const refused = (await stopsOf(db, ["sending"])).some(
    (s) => s.reason === "permission",
  );
  if (!maySend || refused) return "stopped";
  return state === "paused" ? "paused" : "works";
}
