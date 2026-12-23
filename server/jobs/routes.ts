import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { jobCalls } from "../db/schema.ts";
import { askAllAgain } from "../google/ask-again.ts";
import { logError } from "../log.ts";
import type { DailyTask } from "./handlers.ts";
import {
  DELIVER_PATH,
  DELIVERY_MAX_ATTEMPTS,
  processOutbox,
  ROUTE_LIMIT_MS,
  type Handlers,
} from "./outbox.ts";
import { appUrl, type QStashClient } from "./qstash.ts";
import { handOverJobs } from "./schedule.ts";
import { checkJobs } from "./stopped-jobs.ts";

// The two routes QStash calls. Both refuse anything QStash
// didn't sign, before touching the database.

type Deps = {
  db: Database;
  qstash: QStashClient | null;
  handlers: Handlers;
};

// How long each goes on starting outbox work, of the time it can run. The rest
// is for the work under way to end in and, in the sweep, for the daily tasks.
const DELIVERY_MS = 200 * 1000;
const SWEEP_MS = 120 * 1000;

/** Reading failure notices: the sweep's last task does it. */
const DAILY_TASKS_DO = ["bounce-check"];

// QStash calls again this often when a call fails, its own default.
const QSTASH_RETRIES = 3;

// What a delivery's body may say: the scheduled job it's for (schedule.ts).
const DeliveryBody = z.object({ job: z.string().max(500).optional() });

/** QStash's call after an action queued work, or when a job's slot comes. */
export async function handleDeliver(
  request: Request,
  { db, qstash, handlers }: Deps,
): Promise<Response> {
  if (!(await fromQStash(request, qstash))) return refused();
  await countCall(db);
  // Every pending row, not only the action's, so work a lost message left
  // behind goes out with this one.
  const body = DeliveryBody.safeParse(await request.json().catch(() => null));
  await askInCaseThisDies(request, qstash!);
  const result = await processOutbox(db, handlers, {
    maxAttempts: DELIVERY_MAX_ATTEMPTS,
    forJob: body.success ? body.data.job : undefined,
    limitMs: DELIVERY_MS,
  });
  const asked = await askForTheRest(qstash!, "delivery", result);
  // QStash is back, if it was down when these were saved, or its token is right
  // again.
  await checkJobs(db);
  await handOverJobs(db, qstash);
  // A failure answers 500, so QStash calls again with growing waits.
  return result.failed || !asked
    ? text("Some work failed", 500)
    : text("OK", 200);
}

/** The daily sweep, at 6:00 am chapter time. */
export async function handleSweep(
  request: Request,
  { db, qstash, handlers, tasks }: Deps & { tasks: readonly DailyTask[] },
): Promise<Response> {
  if (!(await fromQStash(request, qstash))) return refused();
  await countCall(db);
  await checkJobs(db);
  await askAllAgain(db);
  await handOverJobs(db, qstash);
  // Every pending row, including ones deliveries gave up on. One still
  // failing waits for tomorrow rather than repeating the whole sweep.
  await askInCaseThisDies(request, qstash!);
  const result = await processOutbox(db, handlers, {
    limitMs: SWEEP_MS,
    leave: DAILY_TASKS_DO,
  });

  let failed = !(await askForTheRest(qstash!, "sweep", result));
  for (const task of tasks) {
    try {
      await task({ db, qstash });
    } catch (error) {
      failed = true;
      logError("A daily task failed", error);
    }
  }
  return failed ? text("A daily task failed", 500) : text("OK", 200);
}

/** Calls QStash has made to HQ today, against its free 1,000 a day. */
export async function jobCallsToday(db: Database): Promise<number> {
  const [row] = await db
    .select({ calls: jobCalls.calls })
    .from(jobCalls)
    .where(eq(jobCalls.day, utcDay()));
  return row?.calls ?? 0;
}

/**
 * Asks for a delivery for what this one leaves: at once when it ran out of
 * time or work asked for one in vain, once another delivery's hold on a row
 * has ended, since one that died never finishes it, or once the time a row was
 * left until has come. False when QStash couldn't be asked.
 */
async function askForTheRest(
  qstash: QStashClient,
  after: "delivery" | "sweep",
  {
    more,
    heldUntil,
    waits = [],
    notTaken,
  }: Awaited<ReturnType<typeof processOutbox>>,
): Promise<boolean> {
  try {
    if (more || notTaken) {
      await qstash.publish({
        url: appUrl(DELIVER_PATH),
        body: {},
        // Deliveries that run out of time together go on as one. The sweep's
        // is its own: only it gives the rows left to it their tries back.
        deduplicationId: `more-${after}-${Math.floor(now().getTime() / 60_000)}`,
      });
    }
    const times = heldUntil ? [heldUntil, ...waits] : waits;
    // Rows left until much the same time go in one delivery.
    for (const mark of new Set(times.map(markAfter))) {
      await askAt(qstash, mark);
    }
    return true;
  } catch (error) {
    logError("Couldn't ask QStash for another delivery", error);
    return false;
  }
}

/**
 * QStash's last try has nobody to come after it if it dies holding a row, so
 * it asks first.
 */
async function askInCaseThisDies(request: Request, qstash: QStashClient) {
  if (Number(request.headers.get("upstash-retried")) < QSTASH_RETRIES) return;
  try {
    // Every hold it takes ends within two of its own limits.
    const at = new Date(now().getTime() + 2 * ROUTE_LIMIT_MS);
    await askAt(qstash, markAfter(at));
  } catch (error) {
    logError("Couldn't ask QStash for a later delivery", error);
  }
}

const ASK_EVERY_MS = 5 * 60 * 1000;

/** The next 5-minute mark after `at`. */
const markAfter = (at: Date) =>
  (Math.floor(at.getTime() / ASK_EVERY_MS) + 1) * ASK_EVERY_MS;

/**
 * A delivery at this mark. Deliveries that find the same row held ask for the
 * same one, which QStash sends once.
 */
async function askAt(qstash: QStashClient, mark: number) {
  await qstash.publish({
    url: appUrl(DELIVER_PATH),
    body: {},
    delaySeconds: (mark - now().getTime()) / 1000,
    deduplicationId: `held-${mark}`,
  });
}

async function fromQStash(request: Request, qstash: QStashClient | null) {
  return qstash !== null && (await qstash.verify(request));
}

// QStash's day, and its daily limit, run on UTC.
function utcDay(): string {
  return now().toISOString().slice(0, 10);
}

async function countCall(db: Database): Promise<void> {
  await db
    .insert(jobCalls)
    .values({ day: utcDay(), calls: 1 })
    .onConflictDoUpdate({
      target: jobCalls.day,
      set: { calls: sql`${jobCalls.calls} + 1` },
    });
}

function refused(): Response {
  return text("Not from QStash", 401);
}

function text(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" },
  });
}
