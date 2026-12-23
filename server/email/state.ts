import type { Database } from "../db/index.ts";
import { loadGoogleStatus } from "../google/status.ts";
import { cannotBeUsed } from "../google/warning.ts";

/**
 * Whether HQ can send email now: "stopped" until someone fixes the sending
 * account, or "paused" while Gmail takes no more.
 */
export async function emailState(
  db: Database,
  env: Record<string, string | undefined> = process.env,
): Promise<"works" | "paused" | "stopped"> {
  const { state, missingAccess } = (await loadGoogleStatus(db, env)).sending;
  if (cannotBeUsed(state) || missingAccess) return "stopped";
  return state === "paused" ? "paused" : "works";
}
