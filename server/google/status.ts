import { and, eq, inArray, isNull, min } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { googleConnections, members, outbox } from "../db/schema.ts";
import { memberName } from "../members/name.ts";
import { GoogleConnectionBroken, GoogleNeedsPermission } from "./client.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { addressIn, GOOGLE_ACCOUNTS, sameAddress } from "./connect.ts";
import type { GoogleAccount } from "./tokens.ts";

// What the Google connection screen and the admins' warning show about each
// of HQ's accounts.

export type AccountStatus = {
  account: GoogleAccount;
  /** The address the account must be signed in as; null until the chapter sets it. */
  address: string | null;
  /** "wrong-account": connected, but not as `address`. */
  state: "never" | "connected" | "broken" | "wrong-account";
  /** The address it's connected as; null while it never was. */
  connectedAs: string | null;
  connectedAt: Date | null;
  /** The member who signed in as it, as their name. */
  connectedBy: string | null;
  brokenAt: Date | null;
  /** Connected, but without a permission HQ needs. */
  missingAccess: boolean;
  /** Work held back until the account is connected again. */
  waiting: number;
};

/** What processOutbox records for work this account holds back until it's connected again. */
const heldBackBy = (accounts: GoogleAccount[]) =>
  and(
    isNull(outbox.doneAt),
    inArray(
      outbox.lastError,
      accounts.flatMap((a) => [
        new GoogleConnectionBroken(a).message,
        new GoogleNeedsPermission(a).message,
      ]),
    ),
  );

/**
 * Outbox rows that stopped because this account isn't connected, or is without
 * a permission they need.
 */
export async function countWaiting(
  db: Database,
  account: GoogleAccount,
): Promise<number> {
  return db.$count(outbox, heldBackBy([account]));
}

/** When the oldest work held for any of these accounts was queued. */
export async function oldestWaiting(
  db: Database,
  accounts: GoogleAccount[],
): Promise<Date | null> {
  if (accounts.length === 0) return null;
  const [row] = await db
    .select({ at: min(outbox.createdAt) })
    .from(outbox)
    .where(heldBackBy(accounts));
  return row.at;
}

export async function loadGoogleStatus(
  db: Database,
): Promise<Record<GoogleAccount, AccountStatus>> {
  const rows = await db
    .select({
      account: googleConnections.account,
      email: googleConnections.email,
      connectedAt: googleConnections.connectedAt,
      brokenAt: googleConnections.brokenAt,
      refusedAt: googleConnections.refusedAt,
      scopes: googleConnections.scopes,
      firstName: members.firstName,
      preferredFirstName: members.preferredFirstName,
      lastName: members.lastName,
    })
    .from(googleConnections)
    .leftJoin(members, eq(members.id, googleConnections.connectedBy));
  // Read once for every account.
  const settings = await getChapterSettings(db);
  const status = async (account: GoogleAccount): Promise<AccountStatus> => {
    const row = rows.find((r) => r.account === account);
    const address = addressIn(settings, account);
    const wrong = row && address && !sameAddress(row.email, address);
    // Connected before HQ asked for a permission it uses now, or Google
    // refused something it does.
    const missingAccess =
      !!row &&
      ((row.scopes.length > 0 &&
        GOOGLE_ACCOUNTS[account].scopes.some((s) => !row.scopes.includes(s))) ||
        row.refusedAt !== null);
    const waiting =
      row?.brokenAt || wrong || missingAccess
        ? await countWaiting(db, account)
        : 0;
    return {
      account,
      address,
      state: !row
        ? "never"
        : row.brokenAt
          ? "broken"
          : wrong
            ? "wrong-account"
            : "connected",
      connectedAs: row?.email ?? null,
      connectedAt: row?.connectedAt ?? null,
      connectedBy:
        row?.firstName != null && row.lastName != null
          ? memberName({
              firstName: row.firstName,
              preferredFirstName: row.preferredFirstName,
              lastName: row.lastName,
            })
          : null,
      brokenAt: row?.brokenAt ?? null,
      missingAccess,
      waiting,
    };
  };
  const [sending, calendar, files] = await Promise.all([
    status("sending"),
    status("calendar"),
    status("files"),
  ]);
  return { sending, calendar, files };
}
