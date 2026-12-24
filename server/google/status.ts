import { and, eq, isNull, like, lt, min, or, sql } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { googleConnections, members, outbox } from "../db/schema.ts";
import {
  deliverSoon,
  DELIVERY_MAX_ATTEMPTS,
  queueSideEffect,
} from "../jobs/outbox.ts";
import { getQStash, type QStashClient } from "../jobs/qstash.ts";
import { logError } from "../log.ts";
import { memberName } from "../members/name.ts";
import { EMAILS_PAUSED, emailLimit, type EmailLimit } from "../email/limit.ts";
import { isLimit, stopsEverything, stopsOf, type Stop } from "../stopped.ts";
import {
  GoogleCalendarLimit,
  GoogleConnectionBroken,
  GoogleNeedsPermission,
  GoogleStopped,
  missingSettings,
} from "./client.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { addressIn, GOOGLE_ACCOUNTS, sameAddress } from "./connect.ts";
import { canReadToken, googleKeyWorks, type GoogleAccount } from "./tokens.ts";

// What the Google connection screen and the admins' warning show about each
// of HQ's accounts.

export type AccountStatus = {
  account: GoogleAccount;
  /** The address the account must be signed in as; null until the chapter sets it. */
  address: string | null;
  /**
   * "broken": Google ended HQ's access. "unreadable": its saved token can't be
   * read, so it has to be connected again. "wrong-account": connected, but not
   * as `address`. "not-working": the key the tokens are saved with is missing
   * or malformed, or Google refuses HQ's own sign-in details, so connecting
   * again wouldn't help. "refused": Google doesn't let HQ use it until someone
   * changes something in Google Workspace. "paused": a limit is reached, which
   * clears by itself.
   */
  state:
    | "never"
    | "connected"
    | "broken"
    | "unreadable"
    | "wrong-account"
    | "not-working"
    | "refused"
    | "paused";
  /** Why Google refuses it, and since when, while it does. */
  stopped?: Stop & {
    /** For email: whose limit it is, and when HQ asks again. */
    emails?: EmailLimit;
  };
  /** The address it's connected as; null while it never was. */
  connectedAs: string | null;
  connectedAt: Date | null;
  /** The member who signed in as it, as their name. */
  connectedBy: string | null;
  brokenAt: Date | null;
  /** Connected, but without a permission HQ needs. */
  missingAccess: boolean;
  /** The sending account's, when that permission is the one to send email. */
  cantSend?: true;
  /** Work held back until the account can be used, or since then until the next delivery. */
  waiting: number;
};

const SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

/** What processOutbox records for work held back until this account can be used again. */
const heldBackBy = (accounts: GoogleAccount[]) =>
  and(
    isNull(outbox.doneAt),
    or(
      // Each can end with a note that the work was refused itself.
      ...accounts.flatMap((a) =>
        [
          new GoogleConnectionBroken(a),
          new GoogleNeedsPermission(a),
          new GoogleStopped(a, "not-allowed"),
        ].map(({ message }) => like(outbox.lastError, `${message}%`)),
      ),
      accounts.includes("sending")
        ? like(outbox.lastError, `${EMAILS_PAUSED}%`)
        : undefined,
      // This one counts as a failure, so it's kept with where it happened.
      accounts.includes("calendar")
        ? like(outbox.lastError, `%${GoogleCalendarLimit.SAYS}%`)
        : undefined,
    ),
  );

/** The emails a row still has to send: a batch has one for each person. */
const emailsInRow = sql<number>`case
  when jsonb_typeof(${outbox.payload}->'invitations') = 'array'
    then jsonb_array_length(${outbox.payload}->'invitations') - cardinality(${outbox.doneSteps})
  when jsonb_typeof(${outbox.payload}->'memberIds') = 'array'
    then jsonb_array_length(${outbox.payload}->'memberIds')
  else 1 end`;

/**
 * Emails or calendar changes that stopped because this account isn't
 * connected, or is without a permission they need.
 */
export async function countWaiting(
  db: Database,
  account: GoogleAccount,
): Promise<number> {
  if (account !== "sending") return db.$count(outbox, heldBackBy([account]));
  const [row] = await db
    .select({ emails: sql<number>`coalesce(sum(${emailsInRow}), 0)::int` })
    .from(outbox)
    .where(heldBackBy([account]));
  return row!.emails;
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

/** Only notes that a delivery was asked for this hour: the delivery is what counts. */
export const HELD_WORK_KIND = "google-held-work";

/**
 * Asks for a delivery when work is still held for an account that works again,
 * as after the right key is put back: nothing else would send it before the
 * next change or the daily sweep. At most once an hour, however often it's
 * called, since QStash allows so many messages a day. A request QStash misses
 * uses up that hour's, and the next change or the daily sweep sends the work.
 * For after a page is shown, so it never throws.
 */
export async function askForHeldWork(
  db: Database,
  status: Record<GoogleAccount, AccountStatus>,
  qstash: QStashClient | null = getQStash(),
): Promise<void> {
  const ready = Object.values(status)
    .filter((a) => a.state === "connected" && !a.missingAccess && a.waiting > 0)
    .map((a) => a.account);
  if (!qstash || ready.length === 0) return;
  try {
    // A delivery leaves the ones that failed too often to the daily sweep.
    const sendable = await db.$count(
      outbox,
      and(heldBackBy(ready), lt(outbox.attempts, DELIVERY_MAX_ATTEMPTS)),
    );
    if (sendable === 0) return;
    const queued = await queueSideEffect(db, {
      key: `${HELD_WORK_KIND}:${now().toISOString().slice(0, 13)}`,
      kind: HELD_WORK_KIND,
      payload: {},
    });
    if (queued) await deliverSoon(qstash);
  } catch (error) {
    logError("Couldn't ask for a delivery of held Google work", error);
  }
}

export async function loadGoogleStatus(
  db: Database,
  env: Record<string, string | undefined> = process.env,
): Promise<Record<GoogleAccount, AccountStatus>> {
  const keyWorks = googleKeyWorks(env);
  const rows = await db
    .select({
      account: googleConnections.account,
      email: googleConnections.email,
      connectedAt: googleConnections.connectedAt,
      brokenAt: googleConnections.brokenAt,
      refusedAt: googleConnections.refusedAt,
      scopes: googleConnections.scopes,
      refreshToken: googleConnections.refreshToken,
      firstName: members.firstName,
      preferredFirstName: members.preferredFirstName,
      lastName: members.lastName,
    })
    .from(googleConnections)
    .leftJoin(members, eq(members.id, googleConnections.connectedBy));
  // Read once for every account.
  const settings = await getChapterSettings(db);
  const stops = await stopsOf(db, ["client", "sending", "calendar", "files"]);
  const client = stops.find(
    (s) =>
      s.service === "client" &&
      (s.reason !== "missing" || missingSettings(env).length > 0),
  );
  const emails = await emailLimit(db);
  /** What stops this account alone. */
  const stopOf = (account: GoogleAccount): AccountStatus["stopped"] => {
    const theirs = stops.filter(
      (s) => s.service === account && s.reason !== "permission",
    );
    // What stops all of it says more than a limit on some of it.
    const stop = theirs.find((s) => stopsEverything(s.reason)) ?? theirs.at(0);
    if (stop?.reason !== "limit" || account !== "sending") return stop;
    // Email's limit is over once nothing is held for it.
    return emails ? { ...stop, emails } : undefined;
  };
  const status = async (account: GoogleAccount): Promise<AccountStatus> => {
    const row = rows.find((r) => r.account === account);
    const address = addressIn(settings, account);
    const wrong = row && address && !sameAddress(row.email, address);
    // Connected before HQ asked for a permission it uses now, or Google
    // refused something it does.
    const missingAccess =
      !!row &&
      keyWorks &&
      ((row.scopes.length > 0 &&
        GOOGLE_ACCOUNTS[account].scopes.some((s) => !row.scopes.includes(s))) ||
        row.refusedAt !== null);
    // Without the one to read its mailbox, email still goes out.
    const cantSend =
      missingAccess &&
      account === "sending" &&
      ((row.scopes.length > 0 && !row.scopes.includes(SEND_SCOPE)) ||
        stops.some((s) => s.service === account && s.reason === "permission"));
    const own = stopOf(account);
    // As when Google ended its access, and the way out is the same.
    const signInRefused = own?.reason === "sign-in" ? own.since : null;
    const state = !row
      ? "never"
      : !keyWorks || client
        ? "not-working"
        : row.brokenAt || signInRefused
          ? "broken"
          : !canReadToken(row.refreshToken, env)
            ? "unreadable"
            : wrong
              ? "wrong-account"
              : // Without the permission to send, a limit on sending says nothing.
                own && !(cantSend && isLimit(own.reason))
                ? isLimit(own.reason)
                  ? "paused"
                  : "refused"
                : "connected";
    // One that needs connecting again is that first, whatever else it met.
    const stopped =
      state === "not-working"
        ? client
        : state === "refused" || state === "paused"
          ? own
          : undefined;
    // Counted for one that works, too: what was held while it couldn't be used
    // stays held until the next delivery.
    // Email waits for a sending account that was never connected as well.
    const waiting =
      row || account === "sending" ? await countWaiting(db, account) : 0;
    return {
      account,
      address,
      state,
      ...(stopped && { stopped }),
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
      brokenAt: row?.brokenAt ?? (row ? signInRefused : null),
      missingAccess,
      ...(cantSend && { cantSend }),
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
