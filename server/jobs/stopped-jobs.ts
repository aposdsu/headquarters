import { and, isNull, lte } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { outbox, scheduledJob } from "../db/schema.ts";
import { logError } from "../log.ts";
import { clearStopped, noteStopped, stopsOf } from "../stopped.ts";
import { qstashTakesToken, QStashRefusedToken } from "./qstash.ts";
import { allIn } from "../in-turn.ts";

// QStash refusing HQ's token (stopped.ts). What someone has just done still
// goes out, from the server that queued it; work for later waits.

/** Notes it when that's why QStash didn't take a message. */
export async function noteIfRefused(
  db: Database,
  error: unknown,
): Promise<void> {
  if (error instanceof QStashRefusedToken) {
    await noteStopped(db, "jobs", "token-refused");
  }
}

/**
 * While the token is refused, asks QStash whether it still is, and clears it
 * when it isn't. "works" when it isn't stopped at all.
 */
export async function checkJobs(
  db: Database,
): Promise<"works" | "refused" | "no-answer"> {
  if ((await stopsOf(db, ["jobs"])).length === 0) return "works";
  try {
    if (!(await qstashTakesToken())) return "refused";
  } catch (error) {
    logError("Couldn't ask QStash whether it takes the token", error);
    return "no-answer";
  }
  await clearStopped(db, "jobs", { by: "read" });
  return "works";
}

/** Work whose time has come and that hasn't been carried out. */
export async function countJobsWaiting(db: Database): Promise<number> {
  const [due, queued] = await allIn(db, [
    async () =>
      db.$count(
        scheduledJob,
        and(isNull(scheduledJob.queuedAt), lte(scheduledJob.runAt, now())),
      ),
    async () => db.$count(outbox, isNull(outbox.doneAt)),
  ]);
  return due + queued;
}
