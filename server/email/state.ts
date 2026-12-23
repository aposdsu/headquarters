import { eq } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { googleConnections } from "../db/schema.ts";
import { loadGoogleStatus } from "../google/status.ts";
import { cannotBeUsed } from "../google/warning.ts";
import { stopsOf } from "../stopped.ts";

const SEND = "https://www.googleapis.com/auth/gmail.send";

/**
 * Whether HQ can send email now: "stopped" until someone fixes the sending
 * account, or "paused" while Gmail takes no more. Without the permission to
 * read its mailbox, the account still sends.
 */
export async function emailState(
  db: Database,
  env: Record<string, string | undefined> = process.env,
): Promise<"works" | "paused" | "stopped"> {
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
