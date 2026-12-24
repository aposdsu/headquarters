import type { Database } from "../db/index.ts";
import { chapterSettings } from "../db/schema.ts";
import { ADDRESS_SETTING, GOOGLE_ACCOUNTS } from "../google/connect.ts";
import { getGoogleConnection, saveGoogleConnection } from "../google/tokens.ts";
import { REFRESH_TOKEN, SENDING_ADDRESS } from "./settings.ts";

type Env = Record<string, string | undefined>;

/**
 * Connects the made-up sending account, as an admin does with a real one,
 * which also puts right one whose access ended. Google's own sign-in screen has
 * no mock yet.
 */
export async function connectSendingAccount(
  db: Database,
  env: Env = process.env,
): Promise<void> {
  const value = SENDING_ADDRESS;
  await db
    .insert(chapterSettings)
    .values({ name: ADDRESS_SETTING.sending, value })
    .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
  await saveGoogleConnection(
    db,
    {
      account: "sending",
      email: SENDING_ADDRESS,
      refreshToken: REFRESH_TOKEN,
      scopes: GOOGLE_ACCOUNTS.sending.scopes,
    },
    env,
  );
}

/** Whether it's connected, and works. */
export async function isSendingAccountConnected(
  db: Database,
  env: Env = process.env,
): Promise<boolean> {
  const connection = await getGoogleConnection(db, "sending", env);
  return (
    connection?.status === "connected" && connection.email === SENDING_ADDRESS
  );
}
