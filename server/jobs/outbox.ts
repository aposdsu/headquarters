import { AsyncLocalStorage } from "node:async_hooks";
import { waitUntil } from "@vercel/functions";
import {
  and,
  asc,
  eq,
  inArray,
  is,
  isNull,
  lt,
  lte,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { PgTransaction } from "drizzle-orm/pg-core";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { outbox, scheduledJob } from "../db/schema.ts";
import { logError, logLine } from "../log.ts";
import { recordRun } from "../logs/runs.ts";
import { inOrder } from "./priority.ts";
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
  /** If this fails too, the row is left to the daily sweep. */
  lastTry?: boolean;
}) => Promise<void>;

/** What carries out each kind of work, by the row's `kind`. */
export type Handlers = Record<string, Handler>;

/**
 * Work that can't go out until something outside the row changes, such as a
 * Google account that needs new access, or Gmail's daily limit passing.
 * The row stays pending without counting an attempt, so it isn't left to the
 * daily sweep and goes out, in its turn, on the first delivery after that. Only
 * one left until a time counts each wait (LeftUntil).
 */
export class Waiting extends Error {}

/**
 * Work its service asked to be left until a time. The row is held until then, so
 * no delivery tries it before. Whoever throws this saves a job first that wakes a
 * delivery after it: a request to QStash alone could get lost. Each wait counts
 * as a try, so one its service never takes is left to the daily sweep in the end.
 */
export class LeftUntil extends Waiting {
  readonly until: Date;
  constructor(until: Date, message: string) {
    super(message);
    this.until = until;
  }
}

/**
 * Work the service it's for refuses, where asking again soon won't help but
 * another day may. The row is left to the daily sweep at once, and isn't
 * reported as a failure each time.
 */
export class UntilSweep extends Error {}

/**
 * Work that got as far as it may in a day and carries on in the next daily
 * sweep. Nothing refused it, so it isn't listed as failing.
 */
export class MoreTomorrow extends UntilSweep {
  readonly onlyWaits = true;
}

/**
 * Whether a try only has to wait. An error that counts as a failed try but only
 * means a limit has to pass says so with `onlyWaits`.
 */
export const onlyWaits = (error: unknown): boolean =>
  error instanceof Waiting ||
  (error instanceof Error && "onlyWaits" in error && error.onlyWaits === true);

/**
 * In the error of work that a service refused itself, while others may be let
 * through. It goes after everything else from then on, so it isn't always what
 * finds out for the rest.
 */
export const WAS_REFUSED = "(This one was refused itself.)";

/**
 * A row that has failed this often waits for the daily sweep, so one broken
 * row can't fail every delivery and spend QStash's retries.
 */
export const DELIVERY_MAX_ATTEMPTS = 5;

export const DELIVER_PATH = "/api/jobs/deliver";

/**
 * How long Vercel lets the job routes run before it stops them: their own
 * `maxDuration`, which has to be a number written in each route's file.
 */
export const ROUTE_LIMIT_MS = 300 * 1000;

// A delivery holds a row this long: longer than it can run, so past it that
// delivery has died and another may take the row over.
const CLAIM_MS = ROUTE_LIMIT_MS + 60 * 1000;
const CLOCKS_DIFFER_MS = 60 * 1000;

// QStash's clock and ours can differ by a moment, so a job counts as due this
// close to its slot when the call is its own. Otherwise that call could find
// it not yet due, and it would wait for the next sweep. Any other call waits
// for the slot itself, so a deadline never passes early.
export const DUE_EARLY_MS = 60 * 1000;

/** No time is left in this delivery. The row carries on in the next one. */
export class OutOfTime extends Waiting {}

// The delivery running now: when it stops, for work that takes many calls,
// whether it has got anything done, whether this row ran out of time or was
// refused itself before, and whether work asked for another delivery that
// QStash didn't take.
type Delivery = {
  until?: Date;
  progress: boolean;
  ranOut?: boolean;
  wasRefused?: boolean;
  notTaken?: true;
};
const running = new AsyncLocalStorage<Delivery>();

/**
 * Stops the row here when this delivery has no time left for another call,
 * or won't have after waiting `waitMs`. Another delivery then carries on, so
 * work that calls this between people has to skip the ones it already reached.
 */
export function stopIfOutOfTime(waitMs = 0): void {
  const delivery = running.getStore();
  const until = delivery?.until;
  if (until && now().getTime() + waitMs >= until.getTime()) {
    delivery.ranOut = true;
    throw new OutOfTime("Carries on in the next delivery.");
  }
}

/** Whether a service refused the work being carried out itself, in an earlier try. */
export const wasRefusedBefore = (): boolean =>
  running.getStore()?.wasRefused ?? false;

/** Says part of a row's work is done for good, such as one of many emails. */
export function madeProgress(): void {
  const delivery = running.getStore();
  if (delivery) delivery.progress = true;
}

/** Runs `work` as part of no delivery, though one may have started it. */
export const outsideDelivery = <T>(work: () => T): T => running.exit(work);

// Transactions that queued work, so defineAction knows to ask for a delivery
// once they commit.
const queuedIn = new WeakSet<object>();

export function queuedWorkIn(tx: object): boolean {
  return queuedIn.has(tx);
}

type Try = (db: Database) => Promise<void>;
// What each transaction queued that's also tried as soon as it commits.
const triedIn = new WeakMap<object, { key: string; run: Try }[]>();

/**
 * Queue work outside HQ inside the caller's transaction, so it exists only if
 * the change commits. Queueing a key that's already there is ignored; the
 * answer says whether this call queued it.
 *
 * `tryNow` is the same work, tried once as soon as the change commits and the
 * request is answered: for what can't wait for a delivery, and a copy of HQ
 * with no QStash. The row stays for the next delivery if that fails, so it must
 * be safe to do twice. Only for a transaction that `deliverQueued` follows.
 */
export async function queueSideEffect(
  tx: Database,
  work: { key: string; kind: string; payload: unknown },
  tryNow?: Try,
): Promise<boolean> {
  const queued = (await queueSideEffects(tx, [work])) > 0;
  if (tryNow && queued) {
    const tries = triedIn.get(tx) ?? [];
    triedIn.set(tx, [...tries, { key: work.key, run: tryNow }]);
  }
  return queued;
}

/** `queueSideEffect` for many at once, in one statement: how many it queued. */
export async function queueSideEffects(
  tx: Database,
  work: { key: string; kind: string; payload: unknown }[],
): Promise<number> {
  if (work.length === 0) return 0;
  const queued = await tx
    .insert(outbox)
    .values(work)
    .onConflictDoNothing()
    .returning({ id: outbox.id });
  queuedIn.add(tx);
  return queued.length;
}

/**
 * Sends out what a transaction queued, once it has committed. One inside
 * another (`db` is itself a transaction) isn't saved yet and can still be
 * undone, so the outer one takes over what it queued: whatever runs an action
 * inside a transaction has to call this for that transaction too.
 */
export async function deliverQueued(db: Database, tx: object): Promise<void> {
  if (!queuedWorkIn(tx)) return;
  const tries = triedIn.get(tx);
  if (is(db, PgTransaction)) {
    queuedIn.add(db);
    if (tries) triedIn.set(db, [...(triedIn.get(db) ?? []), ...tries]);
    return;
  }
  // Outside any delivery this was called from, which has rows of its own to time.
  if (tries) waitUntil(running.exit(() => tryInTurn(db, tries)));
  await deliverSoon();
}

/** Failed tries after which the rest are left to a delivery. */
const TRIES_FAILED = 3;

async function tryInTurn(
  db: Database,
  tries: readonly { key: string; run: Try }[],
): Promise<void> {
  let failed = 0;
  for (const { key, run } of tries) {
    try {
      await run(db);
      await db
        .update(outbox)
        .set({ doneAt: now() })
        .where(and(eq(outbox.key, key), isNull(outbox.doneAt)));
    } catch {
      // The row is still there, and a delivery reports what keeps failing. One
      // that's refused doesn't stop the rest, but a service that's down does.
      if (++failed === TRIES_FAILED) return;
    }
  }
}

/**
 * Ask QStash to call the delivery route now. Called after a commit, so if it
 * fails the change still stands, and this server delivers the work itself
 * while the person gets their answer. Work that asks from inside a delivery
 * leaves it to that one, and `here: false` leaves it to the next. Answers
 * whether QStash took it.
 */
export async function deliverSoon(
  qstash: QStashClient | null = getQStash(),
  { here = true } = {},
): Promise<boolean> {
  if (!qstash) return false;
  try {
    await qstash.publish({ url: appUrl(DELIVER_PATH), body: {} });
    return true;
  } catch (error) {
    logError("Couldn't ask QStash for a delivery", error);
    const delivery = running.getStore();
    if (delivery) {
      delivery.notTaken = true;
    } else if (here) {
      // Loaded only now: it knows every handler, and they all load this file.
      waitUntil(
        import("./deliver-here.ts").then(({ deliverHere }) =>
          deliverHere(qstash, error),
        ),
      );
    }
    return false;
  }
}

/**
 * A transaction outside any action, such as in Better Auth's hooks, or around
 * several of them. What it queued goes out once it has committed and the request
 * is answered. Inside a delivery it's asked for before the work ends, so that
 * delivery still hears when QStash doesn't take it.
 */
export async function transactionThenDeliver<T>(
  db: Database,
  work: (tx: Database) => Promise<T>,
): Promise<T> {
  let committed: object | undefined;
  const result = await db.transaction((tx) => {
    committed = tx;
    return work(tx);
  });
  if (committed) {
    const sent = deliverQueued(db, committed);
    if (running.getStore()) await sent;
    else waitUntil(sent);
  }
  return result;
}

/**
 * Moves scheduled jobs whose slot has come to the outbox, then carries out
 * every pending row, oldest first. A row whose work fails stays pending and
 * counts in `failed`; it never stops the rows after it. The rows someone is
 * waiting for go first, and emails to many people last (priority.ts).
 *
 * `forJob` is the key of the scheduled job QStash is calling for, if any.
 * `maxAttempts` leaves rows that have failed that often to the daily sweep,
 * so one broken row can't make every delivery fail and spend QStash retries.
 * Without it, the rows left to the sweep go before everything else, and when
 * the time runs out the rest of them get their tries back, so the deliveries
 * after it carry on with them.
 * `leave` names kinds this run doesn't take.
 * `limitMs` is how long to go on starting work. `more` says it ran out after
 * getting something done, and `heldUntil` when the last hold ends of the rows
 * other deliveries have: the caller asks for another delivery for either. One
 * that got nothing done doesn't ask, or it would go on asking all day.
 * `notTaken` says work asked for another delivery and QStash didn't take it.
 */
export async function processOutbox(
  db: Database,
  handlers: Handlers,
  {
    maxAttempts = Infinity,
    forJob,
    limitMs,
    leave = [],
  }: {
    maxAttempts?: number;
    forJob?: string;
    limitMs?: number;
    leave?: readonly string[];
  } = {},
): Promise<{
  processed: number;
  failed: number;
  more?: true;
  heldUntil?: Date;
  notTaken?: true;
}> {
  const until =
    limitMs === undefined ? undefined : new Date(now().getTime() + limitMs);
  await queueDueJobs(db, forJob);

  const pending = await db
    .select({
      id: outbox.id,
      kind: outbox.kind,
      leftToSweep: sql<boolean>`${outbox.attempts} >= ${DELIVERY_MAX_ATTEMPTS}`,
      wasRefused: sql<boolean>`coalesce(${outbox.lastError} like ${`%${WAS_REFUSED}%`}, false)`,
    })
    .from(outbox)
    .where(
      and(
        isNull(outbox.doneAt),
        Number.isFinite(maxAttempts)
          ? lt(outbox.attempts, maxAttempts)
          : undefined,
        leave.length > 0 ? notInArray(outbox.kind, [...leave]) : undefined,
      ),
    )
    .orderBy(asc(outbox.createdAt));

  let processed = 0;
  let failed = 0;
  let heldUntil: Date | undefined;
  const delivery: Delivery = { until, progress: false };
  const rows = inOrder(pending);
  // The first row the time ran out on.
  let stoppedAt: number | undefined;
  for (const [i, { id }] of rows.entries()) {
    if (until && now() >= until) {
      stoppedAt ??= i;
      break;
    }
    // Taking the row in one statement means only one delivery can hold it.
    const [row] = await db
      .update(outbox)
      .set({
        claimedUntil: new Date(now().getTime() + CLAIM_MS),
        // A hold still there when it ended was a delivery that died: one try,
        // so a row that stops every delivery is left to the sweep too.
        attempts: sql`${outbox.attempts} + (${outbox.claimedUntil} is not null)::int`,
        // One that was only waiting for its time was held on purpose.
        failures: sql`${outbox.failures} + (${outbox.claimedUntil} is not null and not ${outbox.waiting})::int`,
        waiting: false,
      })
      .where(
        and(
          eq(outbox.id, id),
          isNull(outbox.doneAt),
          or(isNull(outbox.claimedUntil), lt(outbox.claimedUntil, now())),
        ),
      )
      .returning();
    if (!row) {
      const [other] = await db
        .select({ until: outbox.claimedUntil })
        .from(outbox)
        .where(and(eq(outbox.id, id), isNull(outbox.doneAt)));
      // One held for longer than a delivery can is waiting for its time, which
      // has a job of its own. Servers' clocks can differ by a moment.
      const isWaiting =
        other?.until &&
        other.until.getTime() > now().getTime() + CLAIM_MS + CLOCKS_DIFFER_MS;
      if (
        other?.until &&
        !isWaiting &&
        (!heldUntil || other.until > heldUntil)
      ) {
        heldUntil = other.until;
      }
      continue;
    }

    const done = new Set(row.doneSteps);
    const step: Step = async (name, fn) => {
      if (done.has(name)) return;
      await fn();
      await db
        .update(outbox)
        .set({ doneSteps: sql`array_append(${outbox.doneSteps}, ${name})` })
        .where(eq(outbox.id, id));
      done.add(name);
      delivery.progress = true;
    };

    try {
      const handler = handlers[row.kind];
      if (!handler) throw new Error(`Nothing carries out "${row.kind}".`);
      delivery.ranOut = false;
      delivery.wasRefused = row.lastError?.includes(WAS_REFUSED) ?? false;
      await running.run(delivery, () =>
        handler({
          payload: row.payload,
          step,
          db,
          lastTry: row.attempts + 1 >= DELIVERY_MAX_ATTEMPTS,
        }),
      );
      await db
        .update(outbox)
        .set({ doneAt: now(), claimedUntil: null })
        .where(eq(outbox.id, id));
      await recordRun(db, row, "done", null, false);
      processed++;
      delivery.progress = true;
    } catch (error) {
      const outcome = onlyWaits(error)
        ? { waiting: true }
        : { failures: sql`${outbox.failures} + 1` };
      // Not a failure: retrying can't help until then, and an answer of
      // 500 would only spend QStash's retries.
      if (error instanceof Waiting) {
        if (error instanceof OutOfTime) stoppedAt ??= i;
        await recordRun(db, row, "waiting", error.message, true);
        const until = error instanceof LeftUntil ? error.until : null;
        await db
          .update(outbox)
          .set({
            ...outcome,
            // Waiting beside others doesn't change that it was refused.
            lastError:
              row.lastError?.includes(WAS_REFUSED) &&
              !error.message.includes(WAS_REFUSED)
                ? `${error.message} ${WAS_REFUSED}`
                : error.message,
            claimedUntil: until,
          })
          .where(eq(outbox.id, id));
        continue;
      }
      if (error instanceof UntilSweep) {
        await recordRun(db, row, "waiting", error.message, true);
        await db
          .update(outbox)
          .set({
            ...outcome,
            attempts: sql`greatest(${outbox.attempts}, ${DELIVERY_MAX_ATTEMPTS})`,
            lastError: error.message,
            claimedUntil: null,
          })
          .where(eq(outbox.id, id));
        continue;
      }
      failed++;
      await recordRun(
        db,
        row,
        "failed",
        error instanceof Error ? error.message : String(error),
        row.attempts + 1 < DELIVERY_MAX_ATTEMPTS,
      );
      // The row had more to do when the time ran out, and failed as well.
      if (delivery.ranOut) stoppedAt ??= i;
      // Errors from outside services can quote an address, so the log names
      // the row and the details stay in the database.
      logLine(`Outbox row ${id} (${row.kind}) failed; see last_error.`);
      await db
        .update(outbox)
        .set({
          ...outcome,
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
  const more =
    stoppedAt !== undefined && delivery.progress ? (true as const) : undefined;
  const left = rows.slice(stoppedAt).filter((r) => r.leftToSweep);
  if (more && left.length > 0) {
    await db
      .update(outbox)
      .set({ attempts: 0 })
      .where(
        and(
          inArray(
            outbox.id,
            left.map((r) => r.id),
          ),
          isNull(outbox.doneAt),
          isNull(outbox.claimedUntil),
        ),
      );
  }
  return { processed, failed, more, heldUntil, notTaken: delivery.notTaken };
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
