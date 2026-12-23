import { and, eq, gt, isNull, lt } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { scheduledJob } from "../db/schema.ts";
import { logError } from "../log.ts";
import { DELIVER_PATH } from "./outbox.ts";
import { appUrl, type QStashClient } from "./qstash.ts";
import { slotFor, type Timing } from "./slots.ts";

// Jobs for later. QStash holds a message for up to 7 days, so
// a job due sooner is handed to it straight away; a later one waits in the
// database for the daily sweep.

const QSTASH_MAX_DELAY_MS = 7 * 24 * 60 * 60 * 1000;

// The sweep runs daily at 6:00 am chapter time, so the next one is 23 to 25
// hours away (daylight saving). Handing a job over an hour early is harmless.
const UNTIL_NEXT_SWEEP_MS = 25 * 60 * 60 * 1000;

/**
 * Save a job to run at its slot. Call it inside the action's transaction so
 * the job exists only if the change commits. A key that's already there is
 * ignored.
 */
export async function scheduleJob(
  db: Database,
  qstash: QStashClient | null,
  job: {
    key: string;
    kind: string;
    payload: unknown;
    timing: Timing;
    due: Date;
  },
): Promise<void> {
  const runAt = slotFor(job.timing, job.due);
  const [saved] = await db
    .insert(scheduledJob)
    .values({ key: job.key, kind: job.kind, payload: job.payload, runAt })
    .onConflictDoNothing()
    .returning({ id: scheduledJob.id });
  if (!saved || runAt.getTime() - now().getTime() > QSTASH_MAX_DELAY_MS) {
    return;
  }
  await handOver(db, qstash, { id: saved.id, key: job.key, runAt });
}

/**
 * Move a waiting job to a new slot, on the same row, and hand it over again
 * when that's within 7 days. QStash may still call at the old time; the job
 * isn't due then, so that call does nothing. Answers false when the job has
 * already moved to the outbox.
 */
export async function rescheduleJob(
  db: Database,
  qstash: QStashClient | null,
  job: { key: string; timing: Timing; due: Date },
): Promise<boolean> {
  const runAt = slotFor(job.timing, job.due);
  const [saved] = await db
    .update(scheduledJob)
    .set({ runAt, handedOverAt: null })
    .where(and(eq(scheduledJob.key, job.key), isNull(scheduledJob.queuedAt)))
    .returning({ id: scheduledJob.id });
  if (!saved) return false;
  if (runAt.getTime() - now().getTime() <= QSTASH_MAX_DELAY_MS) {
    await handOver(db, qstash, { id: saved.id, key: job.key, runAt });
  }
  return true;
}

/**
 * Make the job for a time that can change (an event's reminder): saved for
 * `due`, moved when it's already waiting, or taken away when `due` is null or
 * has passed, so nothing goes late. A job that already ran stays as it is.
 */
export async function timeJob(
  db: Database,
  qstash: QStashClient | null,
  job: {
    key: string;
    kind: string;
    payload: unknown;
    timing: Timing;
    due: Date | null;
  },
): Promise<void> {
  const { due } = job;
  if (!due || due.getTime() <= now().getTime()) {
    await db
      .delete(scheduledJob)
      .where(and(eq(scheduledJob.key, job.key), isNull(scheduledJob.queuedAt)));
    return;
  }
  if (await rescheduleJob(db, qstash, { ...job, due })) return;
  await scheduleJob(db, qstash, { ...job, due });
}

/** The sweep's part: hand QStash every waiting job due before the next sweep. */
export async function handOverJobs(
  db: Database,
  qstash: QStashClient | null,
): Promise<void> {
  const waiting = await db
    .select({
      id: scheduledJob.id,
      key: scheduledJob.key,
      runAt: scheduledJob.runAt,
    })
    .from(scheduledJob)
    .where(
      and(
        isNull(scheduledJob.handedOverAt),
        isNull(scheduledJob.queuedAt),
        // Jobs already due move to the outbox in this same sweep.
        gt(scheduledJob.runAt, now()),
        lt(scheduledJob.runAt, new Date(now().getTime() + UNTIL_NEXT_SWEEP_MS)),
      ),
    );
  for (const job of waiting) await handOver(db, qstash, job);
}

async function handOver(
  db: Database,
  qstash: QStashClient | null,
  job: { id: string; key: string; runAt: Date },
): Promise<void> {
  if (!qstash) return;
  try {
    await qstash.publish({
      url: appUrl(DELIVER_PATH),
      body: { job: job.key },
      delaySeconds: (job.runAt.getTime() - now().getTime()) / 1000,
      // A rescheduled job is handed over again for its new time.
      deduplicationId: `job-${job.key}-${job.runAt.getTime()}`,
    });
  } catch (error) {
    // The job stays waiting: the sweep before its slot hands it over, and
    // any delivery after its slot carries it out.
    logError(`Couldn't hand job ${job.id} to QStash`, error);
    return;
  }
  await db
    .update(scheduledJob)
    .set({ handedOverAt: now() })
    .where(eq(scheduledJob.id, job.id));
}
