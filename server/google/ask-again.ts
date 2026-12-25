import { z } from "zod";
import type { Database } from "../db/index.ts";
import type { Handler } from "../jobs/outbox.ts";
import { askLaterIfNobodyWill, stopsEverything, stopsOf } from "../stopped.ts";
import { googleRequest, type GoogleDeps } from "./client.ts";
import {
  GOOGLE_ACCOUNT_IDS,
  googleAccount,
  type GoogleAccount,
} from "./accounts.ts";
import { accessNote, readRefreshToken } from "./tokens.ts";
import { googleUrl } from "./urls.ts";
import { mapInTurn } from "../in-turn.ts";

// Asks Google whether it still refuses one of HQ's accounts, or HQ's own
// sign-in details, by reading something small: no email goes out and no
// calendar changes. What it answers is noted like any other (client.ts).

/** A small read each account may do. */
const READS: Record<GoogleAccount, string> = {
  sending:
    "https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=1",
  calendar:
    "https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=1",
  files:
    "https://www.googleapis.com/drive/v3/files?pageSize=1&fields=files(id)",
};

const SERVICES = ["client", ...GOOGLE_ACCOUNT_IDS] as const;
export type GoogleService = (typeof SERVICES)[number];

/** All accounts use the same sign-in details, so one that can be used asks. */
async function accountFor(
  db: Database,
  service: GoogleService,
  env?: GoogleDeps["env"],
): Promise<GoogleAccount | null> {
  if (service !== "client") return service;
  const refused = (await stopsOf(db, GOOGLE_ACCOUNT_IDS))
    .filter((s) => stopsEverything(s.reason))
    .map((s) => s.service);
  let any: GoogleAccount | null = null;
  for (const account of GOOGLE_ACCOUNT_IDS) {
    if (!(await readRefreshToken(db, account, env))) continue;
    if (!refused.includes(account)) return account;
    any ??= account;
  }
  return any;
}

/** Throws what Google answered. False when no account can ask. */
export async function askAgain(
  db: Database,
  service: GoogleService,
  { evenIfStopped, ...deps }: GoogleDeps & { evenIfStopped?: boolean } = {},
): Promise<boolean> {
  const account = await accountFor(db, service, deps.env);
  if (!account) return false;
  await googleRequest(
    {
      db,
      account,
      url: googleUrl(READS[account], deps.env),
      schema: z.object({}),
      evenIfStopped,
      isAskingAgain: true,
    },
    { retries: 0, ...deps },
  );
  return true;
}

/**
 * Asks once as each account whose access was never used, so the System page
 * tells the truth right after a change of its variable.
 */
export async function tryNewAccess(
  db: Database,
  deps: GoogleDeps = {},
): Promise<void> {
  await mapInTurn(GOOGLE_ACCOUNT_IDS, async (account) => {
    const set = googleAccount(account, deps.env);
    if (!set || (await accessNote(db, account, set.tokenHash))) return;
    // Refused or not, it's noted.
    await askAgain(db, account, { ...deps, evenIfStopped: true }).catch(
      () => {},
    );
  });
}

/** The job booked for when it's time, unless other work has just asked. */
export const askAgainAtItsTime =
  (deps?: GoogleDeps): Handler =>
  async ({ payload, db }) => {
    const { service } = z.object({ service: z.enum(SERVICES) }).parse(payload);
    const stops = await stopsOf(db, [service]);
    if (!stops.some((s) => stopsEverything(s.reason))) return;
    // Refused or not, it's noted, and the next time is booked if there is one.
    await askAgain(db, service, deps).catch(() => {});
  };

/** The daily sweep asks whatever the time, before the work that waits on it. */
export async function askAllAgain(db: Database, deps?: GoogleDeps) {
  for (const { service, reason } of await stopsOf(db, SERVICES)) {
    if (!stopsEverything(reason)) continue;
    await askAgain(db, service as GoogleService, {
      ...deps,
      evenIfStopped: true,
    }).catch(() => {});
    await askLaterIfNobodyWill(db, service);
  }
}
