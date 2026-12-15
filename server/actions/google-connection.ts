import { z } from "zod";
import { GOOGLE_ACCOUNTS } from "../google/connect.ts";
import { countWaiting } from "../google/status.ts";
import { saveGoogleConnection } from "../google/tokens.ts";
import { defineAction } from "./define.ts";

// HQ's own Google accounts (#40, docs/adr/0006). Starting the sign-in and
// checking who signed in are app/api/google and the screen's own code
// (server/google/connect.ts); what changes data is saving the token.

/**
 * Keeps the refresh token of an account an admin just signed in as, after
 * server/google/connect.ts checked it's the right account. Connecting a
 * broken account again is how it's reconnected; its waiting work then goes
 * out on the next delivery. Returns how much was waiting.
 */
export const connectGoogleAccount = defineAction({
  name: "google-connection.connect",
  input: z.object({
    account: z.enum(["sending", "calendar"]),
    email: z.email().max(254),
    refreshToken: z.string().min(1).max(4096),
    scopes: z.array(z.string().max(300)).max(30),
  }),
  permission: "manage-hqs-google-connection",
  run: async ({ tx, actor, input }) => {
    const waiting = await countWaiting(tx, input.account);
    await saveGoogleConnection(tx, { ...input, connectedBy: actor.memberId });
    return { account: input.account, waiting };
  },
  // Never the address or the token: the record's name is the only detail.
  audit: (_input, { account }) => ({
    summary: `Connected HQ's ${account} Google account`,
    recordType: "google-account",
    recordId: account,
    recordName: GOOGLE_ACCOUNTS[account].label,
  }),
});
