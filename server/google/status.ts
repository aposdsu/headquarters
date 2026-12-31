import { and, isNull, like, lt, min, or, sql } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { outbox } from "../db/schema.ts";
import {
  deliverSoon,
  DELIVERY_MAX_ATTEMPTS,
  queueSideEffect,
} from "../jobs/outbox.ts";
import { getQStash, type QStashClient } from "../jobs/qstash.ts";
import { logError } from "../log.ts";
import { EMAILS_PAUSED, emailLimit, type EmailLimit } from "../email/limit.ts";
import { isLimit, stopsEverything, stopsOf, type Stop } from "../stopped.ts";
import {
  GoogleCalendarLimit,
  GoogleConnectionBroken,
  GoogleNeedsPermission,
  GoogleStopped,
  missingSettings,
} from "./client.ts";
import { googleAccount, type GoogleAccount } from "./accounts.ts";
import { accessNote } from "./tokens.ts";
import { allIn } from "../in-turn.ts";

// What the System page and the admins' warning show about each of HQ's
// accounts.

export type AccountStatus = {
  account: GoogleAccount;
  /** The account's address; null while it isn't set up. */
  address: string | null;
  /**
   * "never": its variable is missing or malformed. "broken": Google ended HQ's
   * access. "not-working": Google refuses HQ's own sign-in details, so new
   * access wouldn't help. "refused": Google doesn't let HQ use it until someone
   * changes something in Google Workspace. "paused": a limit is reached, which
   * clears by itself.
   */
  state:
    "never" | "connected" | "broken" | "not-working" | "refused" | "paused";
  /** Why Google refuses it, and since when, while it does. */
  stopped?: Stop & {
    /** For email: whose limit it is, and when HQ asks again. */
    emails?: EmailLimit;
  };
  brokenAt: Date | null;
  /** Google refused something for want of a permission. */
  missingAccess: boolean;
  /** The sending account's, when that permission is the one to send email. */
  cantSend?: true;
  /** Work held back until the account can be used, or since then until the next delivery. */
  waiting: number;
};

/**
 * A waiting row keeps the sentence it was refused with until it's tried
 * again, so one saved while the app called itself something else still counts.
 */
const asWordedBefore = (message: string) =>
  message.replace(/\bthe app\b/i, "HQ");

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
        ]
          .flatMap(({ message }) => [message, asWordedBefore(message)])
          .map((message) => like(outbox.lastError, `${message}%`)),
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
 * Emails or calendar changes that stopped because this account has no access,
 * or is without a permission they need.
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
 * as after it's given new access: nothing else would send it before the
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
    const set = googleAccount(account, env);
    const note = set && (await accessNote(db, account, set.tokenHash));
    const missingAccess = !!note?.refusedAt;
    // Without the one to read its mailbox, email still goes out.
    const cantSend =
      missingAccess &&
      account === "sending" &&
      stops.some((s) => s.service === account && s.reason === "permission");
    // Before its first use, what's noted is about the access it had before.
    const own = note ? stopOf(account) : undefined;
    // As when Google ended its access, and the way out is the same.
    const signInRefused = own?.reason === "sign-in" ? own.since : null;
    const state = !set
      ? "never"
      : client
        ? "not-working"
        : note?.brokenAt || signInRefused
          ? "broken"
          : // Without the permission to send, a limit on sending says nothing.
            own && !(cantSend && isLimit(own.reason))
            ? isLimit(own.reason)
              ? "paused"
              : "refused"
            : "connected";
    // One that needs new access is that first, whatever else it met.
    const stopped =
      state === "not-working"
        ? client
        : state === "refused" || state === "paused"
          ? own
          : undefined;
    return {
      account,
      address: set?.email ?? null,
      state,
      ...(stopped && { stopped }),
      brokenAt: note?.brokenAt ?? signInRefused,
      missingAccess,
      ...(cantSend && { cantSend }),
      // Counted for one that works, too: what was held while it couldn't be
      // used stays held until the next delivery.
      waiting: await countWaiting(db, account),
    };
  };
  const [sending, calendar, files] = await allIn(db, [
    () => status("sending"),
    () => status("calendar"),
    () => status("files"),
  ]);
  return { sending, calendar, files };
}
