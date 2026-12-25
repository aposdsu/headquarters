import { and, eq } from "drizzle-orm";
import { googleAccess } from "../db/schema.ts";
import {
  GOOGLE_ACCOUNT_IDS,
  googleAccount,
  type GoogleAccount,
} from "../google/accounts.ts";
import { getGoogleConnection } from "../google/tokens.ts";
import { CONSENT, consentId } from "./consents.ts";
import type { GoogleSignIn } from "./google-sign-in.ts";
import { kept, type Store } from "./store.ts";
import { mapInTurn } from "../in-turn.ts";

type Env = Record<string, string | undefined>;

/**
 * HQ's own accounts, as this server is set to use them. They work from its first
 * start, with nothing done, until someone ends one's access.
 */
export const createOwnAccounts = (
  store: Store,
  env: Env,
  google: Pick<GoogleSignIn, "connected">,
) => ({
  /** Each one, and whether HQ can use it. */
  async list() {
    const db = await store.tables();
    const given = (await google.connected()).filter(
      ({ project }) => project === "internal",
    );
    return mapInTurn(GOOGLE_ACCOUNT_IDS, async (account) => {
      const connection = await getGoogleConnection(db, account, env);
      const email = connection?.email ?? null;
      return {
        account,
        email,
        works:
          connection?.status === "connected" &&
          given.some((g) => g.email === email),
      };
    });
  },

  /**
   * Gives an account its access again, as a new value for its variable and a
   * redeploy do on the live site.
   */
  async putBack(account: GoogleAccount): Promise<void> {
    const set = googleAccount(account, env);
    if (!set) return;
    const db = await store.tables();
    // With nothing kept about it, its token works.
    await db
      .delete(kept)
      .where(
        and(
          eq(kept.kind, CONSENT),
          eq(kept.id, consentId("internal", set.email)),
        ),
      );
    await db.delete(googleAccess).where(eq(googleAccess.account, account));
  },
});
