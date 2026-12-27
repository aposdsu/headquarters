import { and, inArray, lt } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { outbox } from "../db/schema.ts";

/** Thirty days to the millisecond, whatever the machine's time zone and clocks going forward or back. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Deletes the jobs that sent a notification's email or push, 30 days after they
 * finished. There are one or two for every notification, so they'd outgrow
 * everything else HQ stores.
 *
 * Nothing goes twice without them. Their key is the notification's id, which is
 * made in the same transaction, so nothing ever queues that key again: a
 * reminder for an event months away, or a post put up again, makes a new
 * notification with a new id. What stops the notification itself from being
 * made twice is its own key, kept 12 months, and reminders wait as other kinds
 * of job, which aren't touched here. A delivery only ever takes jobs that
 * aren't done, so a late or repeated call finds nothing. And if one were queued
 * again, the email's own record, also kept 12 months, says it was sent, and a
 * push more than 2 days old isn't sent at all.
 *
 * So the 30 days are only for finding out what happened when a member says
 * something never came. Other kinds stay: some use their finished rows to know
 * what was already done, such as the usage alerts.
 */
export async function deleteFinishedDeliveries(db: Database): Promise<void> {
  await db
    .delete(outbox)
    .where(
      and(
        inArray(outbox.kind, ["notification-email", "push"]),
        lt(outbox.doneAt, new Date(now().getTime() - KEEP_MS)),
      ),
    );
}
