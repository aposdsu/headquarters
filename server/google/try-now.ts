import type { Database } from "../db/index.ts";
import { deliverSoon } from "../jobs/outbox.ts";
import { checkJobs } from "../jobs/stopped-jobs.ts";
import { logError } from "../log.ts";
import { takeTry } from "../rate-limit.ts";
import { stopsOf } from "../stopped.ts";
import { askAgain, type GoogleService } from "./ask-again.ts";
import { GoogleConnectionBroken, type GoogleDeps } from "./client.ts";
import { countWaiting } from "./status.ts";

// "Try now": asks a service that refused HQ whether it still does. When it
// works, what waited goes out.

/** Enough for someone putting it right, and too few to do any harm. */
const TRIES = { max: 5, seconds: 60 };

export type Tried =
  | { works: true; emails: number; calendarChanges: number }
  | { works: false; why: "refused" | "no-answer" };

const NOTHING = { works: true, emails: 0, calendarChanges: 0 } as const;

/** `service` is one of HQ's accounts, all of them ("client") or "jobs". */
export async function tryNow(
  db: Database,
  service: GoogleService | "jobs",
  deps?: GoogleDeps,
): Promise<Tried> {
  // It works again already, from another press or work that went through.
  const stops = await stopsOf(
    db,
    service === "client" || service === "jobs"
      ? [service]
      : ["client", service],
  );
  if (stops.length === 0) return NOTHING;
  if (!(await takeTry(db, `try-now|${service}`, TRIES))) {
    return { works: false, why: "no-answer" };
  }
  if (service === "jobs") {
    const answer = await checkJobs(db);
    if (answer !== "works") return { works: false, why: answer };
    await deliverSoon();
    return NOTHING;
  }
  const emails = await countWaiting(db, "sending");
  const calendarChanges = await countWaiting(db, "calendar");
  try {
    if (!(await askAgain(db, service, { ...deps, evenIfStopped: true }))) {
      return { works: false, why: "refused" };
    }
  } catch (error) {
    if (error instanceof GoogleConnectionBroken) {
      return { works: false, why: "refused" };
    }
    logError("Couldn't ask Google whether it works again", error);
    return { works: false, why: "no-answer" };
  }
  const all = service === "client";
  return {
    works: true,
    emails: all || service === "sending" ? emails : 0,
    calendarChanges: all || service === "calendar" ? calendarChanges : 0,
  };
}
