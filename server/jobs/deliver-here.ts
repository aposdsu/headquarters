import { and, inArray, isNull } from "drizzle-orm";
import { now } from "../clock.ts";
import { getDb } from "../db/index.ts";
import { outbox } from "../db/schema.ts";
import { logError } from "../log.ts";
import { FILE_THUMBNAIL_KIND } from "../shared-files/thumbnail.ts";
import { handlers } from "./handlers.ts";
import {
  DELIVER_PATH,
  DELIVERY_MAX_ATTEMPTS,
  processOutbox,
} from "./outbox.ts";
import { appUrl, type QStashClient } from "./qstash.ts";
import { jobsToHandOver } from "./schedule.ts";
import { noteIfRefused } from "./stopped-jobs.ts";

// How long this goes on starting work. The function has already spent some of
// its 300 seconds on the request, and what's under way still has to end.
const HERE_MS = 60 * 1000;

/** Needs the fonts that only the job routes are built with (next.config.ts). */
const NOT_HERE = [FILE_THUMBNAIL_KIND];

/** Work can ask for another delivery each time it runs. */
const MOST_ROUNDS = 5;

/** QStash gets this long to come back before it calls for what's left. */
const ASK_AGAIN_SECONDS = 60;

/**
 * Carries out what's due on the server that queued it, when QStash didn't take
 * the message. Each row is claimed as in any delivery, so nothing goes twice
 * when QStash took the message after all, or when another server does the same.
 * Whatever is left, QStash is asked for once more: it may be back.
 */
export async function deliverHere(
  qstash: QStashClient,
  /** Why it didn't. */
  refusal?: unknown,
): Promise<void> {
  try {
    const db = getDb();
    await noteIfRefused(db, refusal);
    const until = now().getTime() + HERE_MS;
    let result: Awaited<ReturnType<typeof processOutbox>>;
    let rounds = 0;
    do {
      result = await processOutbox(db, handlers, {
        maxAttempts: DELIVERY_MAX_ATTEMPTS,
        limitMs: until - now().getTime(),
        leave: NOT_HERE,
      });
    } while (
      result.notTaken &&
      ++rounds < MOST_ROUNDS &&
      now().getTime() < until
    );
    const { failed, more, heldUntil, notTaken } = result;
    if (
      failed > 0 ||
      more ||
      heldUntil ||
      notTaken ||
      (await db.$count(
        outbox,
        and(isNull(outbox.doneAt), inArray(outbox.kind, NOT_HERE)),
      )) > 0 ||
      (await jobsToHandOver(db)).length > 0
    ) {
      await qstash.publish({
        url: appUrl(DELIVER_PATH),
        body: {},
        delaySeconds: ASK_AGAIN_SECONDS,
        // Everyone who saves something while QStash is down asks for this.
        deduplicationId: `again-${Math.floor(now().getTime() / 60_000)}`,
      });
    }
  } catch (error) {
    // What's left waits for the next delivery, or the daily sweep.
    logError("Couldn't deliver everything without QStash", error);
  }
}
