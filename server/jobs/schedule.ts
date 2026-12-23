import { and, eq, gt, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { outbox, scheduledJob } from "../db/schema.ts";
import { logError } from "../log.ts";
import { DELIVER_PATH } from "./outbox.ts";
import { appUrl, type QStashClient } from "./qstash.ts";
import { slotFor, type Timing } from "./slots.ts";
import { noteIfRefused } from "./stopped-jobs.ts";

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
 * when that's within 7 days, with a new payload when the time is in it.
 * QStash may still call at the old time; the job isn't due then, so that call
 * does nothing. Answers false when the job has already moved to the outbox.
 */
export async function rescheduleJob(
  db: Database,
  qstash: QStashClient | null,
  job: { key: string; timing: Timing; due: Date; payload?: unknown },
): Promise<boolean> {
  const runAt = slotFor(job.timing, job.due);
  const [saved] = await db
    .update(scheduledJob)
    .set({
      runAt,
      handedOverAt: null,
      ...(job.payload !== undefined && { payload: job.payload }),
    })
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
 * has passed, so nothing goes late. One that already ran for an earlier time
 * runs again at `due`, so its handler must be safe to run twice: a reminder's
 * notifications have the day in their key.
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
  // What's left of an earlier run makes way, with its work if that hasn't been
  // carried out yet: it was for the old time.
  const [ran] = await db
    .delete(scheduledJob)
    .where(and(eq(scheduledJob.key, job.key), isNotNull(scheduledJob.queuedAt)))
    .returning({ id: scheduledJob.id });
  if (ran) await db.delete(outbox).where(eq(outbox.key, `job:${job.key}`));
  await scheduleJob(db, qstash, { ...job, due });
}

/**
 * Moves the waiting jobs of these kinds that go at a time of day, after the
 * chapter's time zone changed. `newDue` answers when one goes now, or null to
 * leave it: its payload when the time is in it, and `before` when it says
 * nothing from then on. One whose new time has passed keeps its old one, a
 * little late in the new zone but not lost, or goes at once when its old one
 * is too late.
 *
 * It only saves them. QStash can be slow, and the change holds locks that
 * others wait for, so they're handed over once it's committed, with the daily
 * sweep's new schedule (sweep-schedule.ts).
 */
export async function moveWaitingJobs(
  db: Database,
  kinds: readonly string[],
  newDue: (job: {
    key: string;
    kind: string;
    payload: unknown;
  }) => Promise<{ due: Date; payload?: unknown; before?: Date } | null>,
): Promise<void> {
  const waiting = await db
    .select({
      key: scheduledJob.key,
      kind: scheduledJob.kind,
      payload: scheduledJob.payload,
      runAt: scheduledJob.runAt,
    })
    .from(scheduledJob)
    .where(
      and(inArray(scheduledJob.kind, kinds), isNull(scheduledJob.queuedAt)),
    );
  const at = now();
  for (const { runAt, ...job } of waiting) {
    const moved = await newDue(job);
    if (!moved) continue;
    const { before, payload } = moved;
    let { due } = moved;
    if (due <= at) {
      if (!before || runAt < before || before <= at) continue;
      due = at;
    }
    if (slotFor("reminder", due).getTime() === runAt.getTime()) continue;
    await rescheduleJob(db, null, {
      key: job.key,
      timing: "reminder",
      due,
      payload,
    });
  }
}

/** Waiting jobs due before the next sweep that QStash hasn't taken yet. */
export function jobsToHandOver(db: Database) {
  return db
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
}

/**
 * Hands QStash every waiting job due before the next sweep: the sweep's part,
 * and each delivery's for one QStash didn't take when it was saved. Answers
 * how many QStash didn't take.
 */
export async function handOverJobs(
  db: Database,
  qstash: QStashClient | null,
): Promise<number> {
  const waiting = await jobsToHandOver(db);
  let left = 0;
  for (const job of waiting) if (!(await handOver(db, qstash, job))) left++;
  return left;
}

/** False when QStash didn't take it. With no QStash there's nothing to hand it to. */
async function handOver(
  db: Database,
  qstash: QStashClient | null,
  job: { id: string; key: string; runAt: Date },
): Promise<boolean> {
  if (!qstash) return true;
  try {
    await qstash.publish({
      url: appUrl(DELIVER_PATH),
      body: { job: job.key },
      delaySeconds: (job.runAt.getTime() - now().getTime()) / 1000,
      // A rescheduled job is handed over again for its new time.
      deduplicationId: `job-${job.key}-${job.runAt.getTime()}`,
    });
  } catch (error) {
    // The job stays waiting: the next delivery or sweep before its slot hands
    // it over, and any delivery after its slot carries it out.
    logError(`Couldn't hand job ${job.id} to QStash`, error);
    await noteIfRefused(db, error);
    return false;
  }
  await db
    .update(scheduledJob)
    .set({ handedOverAt: now() })
    .where(eq(scheduledJob.id, job.id));
  return true;
}
