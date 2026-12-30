import { eq, inArray, sql } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { errorLog } from "../db/schema.ts";
import { withoutValues } from "../log.ts";

// A copy of each error, kept beside the one PostHog gets. The same error is
// one row with a count, and only a set number are kept, so a flood of
// different errors can't fill the database.

/** The most errors kept: the ones seen last. */
export const MAX_ERRORS = 500;

const MESSAGE_LENGTH = 300;
const PLACE_LENGTH = 200;

export type RecordedError = {
  message: string;
  location: string;
  appVersion?: string;
  page?: string;
};

/**
 * Keeps one error. One seen before is counted again, and opens again if it
 * was marked as fixed. Values a failed query was given are dropped first.
 */
export async function recordError(
  db: Database,
  error: RecordedError,
): Promise<void> {
  const at = now();
  await db
    .insert(errorLog)
    .values({
      message: withoutValues(error.message).slice(0, MESSAGE_LENGTH),
      location: error.location.slice(0, PLACE_LENGTH),
      appVersion: error.appVersion,
      page: error.page?.slice(0, PLACE_LENGTH),
      firstSeenAt: at,
      lastSeenAt: at,
    })
    .onConflictDoUpdate({
      target: [errorLog.message, errorLog.location],
      set: {
        times: sql`${errorLog.times} + 1`,
        lastSeenAt: at,
        status: "open",
        appVersion: error.appVersion ?? sql`${errorLog.appVersion}`,
        page: error.page ?? sql`${errorLog.page}`,
      },
    });
  const extra = db
    .select({ id: errorLog.id })
    .from(errorLog)
    .orderBy(sql`${errorLog.lastSeenAt} desc`, errorLog.id)
    .offset(MAX_ERRORS);
  await db.delete(errorLog).where(inArray(errorLog.id, extra));
}

/** Closes an error. It opens again by itself if it comes back. */
export async function markFixed(db: Database, id: string): Promise<void> {
  await db.update(errorLog).set({ status: "fixed" }).where(eq(errorLog.id, id));
}
