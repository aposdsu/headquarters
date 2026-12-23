import { and, eq, ne } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { sessions } from "./db/schema.ts";
import { forgetDevices } from "./notifications/devices.ts";

// The one place HQ ends sessions, so everything that has to stop with them
// always does.

/** A browser that stays signed in, by its session's id or token, and its own push address. */
export type KeptBrowser = {
  sessionId?: string;
  token?: string;
  device?: string | null;
};

/**
 * Signs an account out everywhere, or everywhere but in one browser. Push
 * reaches a device whether or not anyone is signed in on it, so it stops on
 * every device but that browser's own.
 */
export async function endSessions(
  tx: Database,
  accountId: string,
  { sessionId, token, device }: KeptBrowser = {},
): Promise<void> {
  await tx
    .delete(sessions)
    .where(
      and(
        eq(sessions.userId, accountId),
        sessionId ? ne(sessions.id, sessionId) : undefined,
        token ? ne(sessions.token, token) : undefined,
      ),
    );
  await forgetDevices(tx, accountId, device);
}
