import { z } from "zod";
import type { Database } from "../db/index.ts";
import { googleConnections } from "../db/schema.ts";
import { deliverSoon } from "../jobs/outbox.ts";
import { checkJobs } from "../jobs/stopped-jobs.ts";
import { logError } from "../log.ts";
import {
  GoogleConnectionBroken,
  GoogleNeedsPermission,
  googleRequest,
  type GoogleDeps,
} from "./client.ts";
import { countWaiting } from "./status.ts";
import type { GoogleAccount } from "./tokens.ts";
import { googleUrl } from "./urls.ts";

// "Try now": asks a service that refused HQ whether it still does, by reading
// something, so no email goes out and no calendar changes. When it works, what
// waited goes out.

/** A small read each account may do. */
const READS: Record<GoogleAccount, string> = {
  sending:
    "https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=1",
  calendar:
    "https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=1",
  files:
    "https://www.googleapis.com/drive/v3/files?pageSize=1&fields=files(id)",
};

export type Tried =
  | { works: true; emails: number; calendarChanges: number }
  | { works: false; why: "refused" | "no-answer" };

/** `service` is one of HQ's accounts, all of them ("client") or "jobs". */
export async function tryNow(
  db: Database,
  service: GoogleAccount | "client" | "jobs",
  deps?: GoogleDeps,
): Promise<Tried> {
  if (service === "jobs") {
    const answer = await checkJobs(db);
    if (answer !== "works") return { works: false, why: answer };
    await deliverSoon();
    return { works: true, emails: 0, calendarChanges: 0 };
  }
  // Every account signs in with the same details, so any of them can tell.
  const account =
    service === "client"
      ? (
          await db
            .select({ account: googleConnections.account })
            .from(googleConnections)
        )[0]?.account
      : service;
  if (!account) return { works: false, why: "refused" };
  const emails = await countWaiting(db, "sending");
  const calendarChanges = await countWaiting(db, "calendar");
  try {
    await googleRequest(
      {
        db,
        account: account as GoogleAccount,
        url: googleUrl(READS[account as GoogleAccount], deps?.env),
        schema: z.object({}),
        evenIfStopped: true,
      },
      { retries: 0, ...deps },
    );
  } catch (error) {
    if (
      error instanceof GoogleConnectionBroken ||
      error instanceof GoogleNeedsPermission
    ) {
      return { works: false, why: "refused" };
    }
    logError("Couldn't ask Google whether it works again", error);
    return { works: false, why: "no-answer" };
  }
  await deliverSoon();
  const all = service === "client";
  return {
    works: true,
    emails: all || account === "sending" ? emails : 0,
    calendarChanges: all || account === "calendar" ? calendarChanges : 0,
  };
}
