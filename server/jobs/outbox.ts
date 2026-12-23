import { and, asc, eq, isNull, lt, lte, or, sql } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { outbox, scheduledJob } from "../db/schema.ts";
import { appUrl, getQStash, type QStashClient } from "./qstash.ts";

// The outbox: work outside HQ is written as a row in the same
// transaction as the change, then carried out by the delivery route, which
// QStash calls. How to add a kind of work: .claude/skills/side-effects/SKILL.md.

/**
 * Runs `fn` unless a step of that name already succeeded for this row, then
 * records it. A crash between the two repeats the step once at most.
 */
export type Step = (name: string, fn: () => Promise<void>) => Promise<void>;

export type Handler = (work: {
  payload: unknown;
  step: Step;
  db: Database;
}) => Promise<void>;

/** What carries out each kind of work, by the row's `kind`. */
export type Handlers = Record<string, Handler>;

/**
 * Work that can't go out until something outside the row changes, such as a
 * Google account an admin has to reconnect, or Gmail's daily limit passing.
 * The row stays pending without counting an attempt, so it isn't left to the
 * daily sweep and goes out, in its turn, on the first delivery after that.
 */
export class Waiting extends Error {}

/**
 * Work the service it's for refuses, where asking again soon won't help but
 * another day may. The row is left to the daily sweep at once, and isn't
 * reported as a failure each time.
 */
export class UntilSweep extends Error {}

/**
 * A row that has failed this often waits for the daily sweep, so one broken
 * row can't fail every delivery and spend QStash's retries.
 */
export const DELIVERY_MAX_ATTEMPTS = 5;

export const DELIVER_PATH = "/api/jobs/deliver";

// A delivery holds a row this long; past it, a delivery that died is assumed
// gone and another may take the row over.
const CLAIM_MS = 10 * 60 * 1000;

// QStash's clock and ours can differ by a moment, so a job counts as due this
// close to its slot when the call is its own. Otherwise that call could find
// it not yet due, and it would wait for the next sweep. Any other call waits
// for the slot itself, so a deadline never passes early.
const DUE_EARLY_MS = 60 * 1000;

// Transactions that queued work, so defineAction knows to ask for a delivery
// once they commit.
const queuedIn = new WeakSet<object>();

export function queuedWorkIn(tx: object): boolean {
  return queuedIn.has(tx);
}

/**
 * Queue work outside HQ inside the caller's transaction, so it exists only if
 * the change commits. Queueing a key that's already there is ignored; the
 * answer says whether this call queued it.
 */
export async function queueSideEffect(
  tx: Database,
  work: { key: string; kind: string; payload: unknown },
): Promise<boolean> {
  const queued = await tx
    .insert(outbox)
    .values(work)
    .onConflictDoNothing()
    .returning({ id: outbox.id });
  queuedIn.add(tx);
  return queued.length > 0;
}

/**
 * Ask QStash to call the delivery route now. Called after a commit, so if it
 * fails the change still stands and the work waits for the next delivery or
 * the daily sweep.
 */
export async function deliverSoon(
  qstash: QStashClient | null = getQStash(),
): Promise<void> {
  if (!qstash) return;
  try {
    await qstash.publish({ url: appUrl(DELIVER_PATH), body: {} });
  } catch (error) {
    console.error("Couldn't ask QStash for a delivery", error);
  }
}

/**
 * Moves scheduled jobs whose slot has come to the outbox, then carries out
 * every pending row, oldest first. A row whose work fails stays pending and
 * counts in `failed`; it never stops the rows after it.
 *
 * `forJob` is the key of the scheduled job QStash is calling for, if any.
 * `maxAttempts` leaves rows that have failed that often to the daily sweep,
 * so one broken row can't make every delivery fail and spend QStash retries.
 */
export async function processOutbox(
  db: Database,
  handlers: Handlers,
  {
    maxAttempts = Infinity,
    forJob,
  }: { maxAttempts?: number; forJob?: string } = {},
): Promise<{ processed: number; failed: number }> {
  await queueDueJobs(db, forJob);

  const pending = await db
    .select({ id: outbox.id })
    .from(outbox)
    .where(
      and(
        isNull(outbox.doneAt),
        Number.isFinite(maxAttempts)
          ? lt(outbox.attempts, maxAttempts)
          : undefined,
      ),
    )
    .orderBy(asc(outbox.createdAt));

  let processed = 0;
  let failed = 0;
  for (const { id } of pending) {
    // Taking the row in one statement means only one delivery can hold it.
    const [row] = await db
      .update(outbox)
      .set({ claimedUntil: new Date(now().getTime() + CLAIM_MS) })
      .where(
        and(
          eq(outbox.id, id),
          isNull(outbox.doneAt),
          or(isNull(outbox.claimedUntil), lt(outbox.claimedUntil, now())),
        ),
      )
      .returning();
    if (!row) continue;

    const done = new Set(row.doneSteps);
    const step: Step = async (name, fn) => {
      if (done.has(name)) return;
      await fn();
      await db
        .update(outbox)
        .set({ doneSteps: sql`array_append(${outbox.doneSteps}, ${name})` })
        .where(eq(outbox.id, id));
      done.add(name);
    };

    try {
      const handler = handlers[row.kind];
      if (!handler) throw new Error(`Nothing carries out "${row.kind}".`);
      await handler({ payload: row.payload, step, db });
      await db
        .update(outbox)
        .set({ doneAt: now(), claimedUntil: null })
        .where(eq(outbox.id, id));
      processed++;
    } catch (error) {
      // Not a failure: retrying can't help until then, and an answer of
      // 500 would only spend QStash's retries.
      if (error instanceof Waiting) {
        await db
          .update(outbox)
          .set({ lastError: error.message, claimedUntil: null })
          .where(eq(outbox.id, id));
        continue;
      }
      if (error instanceof UntilSweep) {
        await db
          .update(outbox)
          .set({
            attempts: sql`greatest(${outbox.attempts}, ${DELIVERY_MAX_ATTEMPTS})`,
            lastError: error.message,
            claimedUntil: null,
          })
          .where(eq(outbox.id, id));
        continue;
      }
      failed++;
      // Errors from outside services can quote an address, so the log names
      // the row and the details stay in the database.
      console.error(`Outbox row ${id} (${row.kind}) failed; see last_error.`);
      await db
        .update(outbox)
        .set({
          attempts: sql`${outbox.attempts} + 1`,
          lastError: (error instanceof Error
            ? (error.stack ?? String(error))
            : String(error)
          ).slice(0, 2000),
          claimedUntil: null,
        })
        .where(eq(outbox.id, id));
    }
  }
  return { processed, failed };
}

async function queueDueJobs(db: Database, forJob?: string): Promise<void> {
  await db.transaction(async (tx) => {
    const due = await tx
      .update(scheduledJob)
      .set({ queuedAt: now() })
      .where(
        and(
          isNull(scheduledJob.queuedAt),
          or(
            lte(scheduledJob.runAt, now()),
            forJob === undefined
              ? undefined
              : and(
                  eq(scheduledJob.key, forJob),
                  lte(
                    scheduledJob.runAt,
                    new Date(now().getTime() + DUE_EARLY_MS),
                  ),
                ),
          ),
        ),
      )
      .returning({
        key: scheduledJob.key,
        kind: scheduledJob.kind,
        payload: scheduledJob.payload,
      });
    if (due.length === 0) return;
    await tx
      .insert(outbox)
      .values(due.map((job) => ({ ...job, key: `job:${job.key}` })))
      .onConflictDoNothing();
  });
}
