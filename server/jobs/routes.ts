import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { jobCalls } from "../db/schema.ts";
import type { DailyTask } from "./handlers.ts";
import { processOutbox, type Handlers } from "./outbox.ts";
import type { QStashClient } from "./qstash.ts";
import { handOverJobs } from "./schedule.ts";

// The two routes QStash calls (docs/adr/0005). Both refuse anything QStash
// didn't sign, before touching the database.

type Deps = {
  db: Database;
  qstash: QStashClient | null;
  handlers: Handlers;
};

// What a delivery's body may say: the scheduled job it's for (schedule.ts).
const DeliveryBody = z.object({ job: z.string().max(500).optional() });

// A row that has failed this often waits for the daily sweep, so one broken
// row can't fail every delivery and spend QStash's retries.
const DELIVERY_MAX_ATTEMPTS = 5;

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
  const { failed } = await processOutbox(db, handlers, {
    maxAttempts: DELIVERY_MAX_ATTEMPTS,
    forJob: body.success ? body.data.job : undefined,
  });
  // A failure answers 500, so QStash calls again with growing waits.
  return failed ? text("Some work failed", 500) : text("OK", 200);
}

/** The daily sweep, at 6:00 am chapter time. */
export async function handleSweep(
  request: Request,
  { db, qstash, handlers, tasks }: Deps & { tasks: readonly DailyTask[] },
): Promise<Response> {
  if (!(await fromQStash(request, qstash))) return refused();
  await countCall(db);
  await handOverJobs(db, qstash);
  // Every pending row, including ones deliveries gave up on. One still
  // failing waits for tomorrow rather than repeating the whole sweep.
  await processOutbox(db, handlers);

  let failed = false;
  for (const task of tasks) {
    try {
      await task({ db, qstash });
    } catch (error) {
      failed = true;
      console.error("A daily task failed", error);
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
