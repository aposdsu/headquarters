import { and, eq } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { chapterSettings } from "../db/schema.ts";
import { ADDRESS_SETTING, GOOGLE_ACCOUNTS } from "../google/connect.ts";
import { getGoogleConnection, saveGoogleConnection } from "../google/tokens.ts";
import { CONSENT, consentId } from "./consents.ts";
import { REFRESH_TOKEN, SENDING_ADDRESS } from "./settings.ts";
import { createStore, kept } from "./store.ts";

type Env = Record<string, string | undefined>;

/**
 * Connects the made-up sending account, as an admin does with a real one,
 * which also puts right one whose access ended. It skips the consent page, so
 * the dev site can send email from its first start.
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
  // With nothing kept about it, its token works.
  await (
    await createStore(() => db).tables()
  )
    .delete(kept)
    .where(
      and(
        eq(kept.kind, CONSENT),
        eq(kept.id, consentId("internal", SENDING_ADDRESS)),
      ),
    );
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
