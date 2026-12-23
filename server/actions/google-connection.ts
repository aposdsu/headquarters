import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  EMAIL_ERROR,
  getChapterSettings,
  NEEDS_ADDRESS,
} from "../chapter-settings.ts";
import { chapterSettings } from "../db/schema.ts";
import {
  ADDRESS_SETTING,
  addressIn,
  GOOGLE_ACCOUNTS,
  sameAddress,
} from "../google/connect.ts";
import {
  countWaiting,
  forgetRefusals,
  loadGoogleStatus,
} from "../google/status.ts";
import {
  GOOGLE_ACCOUNT_IDS,
  saveGoogleConnection,
  type GoogleAccount,
} from "../google/tokens.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { defineAction, Forbidden, InvalidInput } from "./define.ts";

// HQ's own Google accounts. Starting the sign-in and
// checking who signed in are app/api/google and the screen's own code
// (server/google/connect.ts); what changes data is saving the accounts'
// addresses and the token.

const address = z
  .string()
  .trim()
  .min(1, NEEDS_ADDRESS)
  .pipe(z.email(EMAIL_ERROR).max(254, EMAIL_ERROR))
  .optional();

/**
 * Saves the addresses the accounts must be signed in as. An address can be
 * changed but not cleared. An account connected as another address isn't used
 * again until it's reconnected (readRefreshToken), and its work waits.
 * Returns which changed, and how much waiting work can go out now because an
 * address is back to the one its account is connected as.
 */
export const setGoogleAddresses = defineAction({
  name: "google-connection.set-addresses",
  input: z
    .object({ sending: address, calendar: address, files: address })
    .refine(
      (a) => GOOGLE_ACCOUNT_IDS.some((id) => a[id] !== undefined),
      "Change at least one address.",
    ),
  permission: "change-chapter-settings",
  feature: "chapter-setup",
  run: async ({ tx, actor, input }) => {
    // They decide which accounts can be connected, so whoever saves them must
    // be allowed to manage the connection too.
    const access = await loadAccess(tx, actor.memberId);
    if (!can(access, "manage-hqs-google-connection")) throw new Forbidden();
    const before = await getChapterSettings(tx);
    const rows = GOOGLE_ACCOUNT_IDS.flatMap((account) => {
      const value = input[account];
      return value === undefined || value === addressIn(before, account)
        ? []
        : [{ account, name: ADDRESS_SETTING[account], value }];
    });
    const changed = rows.map((r) => r.account);
    const waiting = { emails: 0, calendarChanges: 0 };
    if (rows.length === 0) return { changed, waiting };
    await tx
      .insert(chapterSettings)
      .values(rows.map(({ name, value }) => ({ name, value })))
      .onConflictDoUpdate({
        target: chapterSettings.name,
        set: { value: sql`excluded.value` },
      });
    const status = await loadGoogleStatus(tx);
    const released = (account: GoogleAccount) =>
      changed.includes(account) && status[account].state === "connected";
    if (released("sending")) {
      waiting.emails = await countWaiting(tx, "sending");
    }
    if (released("calendar")) {
      waiting.calendarChanges = await countWaiting(tx, "calendar");
    }
    return { changed, waiting };
  },
  // Which accounts, never their addresses.
  audit: (_input, { changed }) =>
    changed.length === 0
      ? null
      : {
          summary: `Changed the ${changed.length === 1 ? "address" : "addresses"} of the app's ${new Intl.ListFormat("en-US").format(changed)} Google ${changed.length === 1 ? "account" : "accounts"}`,
          recordType: "chapter-settings",
          recordId: "chapter",
          recordName: "Chapter settings",
        },
});

/**
 * Keeps the refresh token of an account an admin just signed in as, after
 * server/google/connect.ts checked it's the right account. Connecting a
 * broken account again is how it's reconnected; its waiting work then goes
 * out on the next delivery. Returns how much was waiting. Refused when the
 * account's address has changed since that check, so a sign-in begun for an
 * older address never replaces one made for the newer.
 */
export const connectGoogleAccount = defineAction({
  name: "google-connection.connect",
  input: z.object({
    account: z.enum(GOOGLE_ACCOUNT_IDS),
    email: z.email().max(254),
    refreshToken: z.string().min(1).max(4096),
    scopes: z.array(z.string().max(300)).max(30),
  }),
  permission: "manage-hqs-google-connection",
  run: async ({ tx, actor, input }) => {
    // Locked, so a change of address waits for this or this sees it.
    const [saved] = await tx
      .select({ address: chapterSettings.value })
      .from(chapterSettings)
      .where(eq(chapterSettings.name, ADDRESS_SETTING[input.account]))
      .for("share");
    if (!saved || !sameAddress(saved.address, input.email)) {
      throw new InvalidInput("email", "The account's address has changed.");
    }
    const waiting = await countWaiting(tx, input.account);
    await saveGoogleConnection(tx, { ...input, connectedBy: actor.memberId });
    await forgetRefusals(tx, input.account);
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
