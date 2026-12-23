import { and, eq, inArray, lte, ne } from "drizzle-orm";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { rateLimits } from "./db/schema.ts";
import { DUE_EARLY_MS } from "./jobs/outbox.ts";
import { getQStash } from "./jobs/qstash.ts";
import { scheduleJob } from "./jobs/schedule.ts";
import { slotFor } from "./jobs/slots.ts";
import { STOPPED_KEY } from "./rate-limit.ts";

// When an outside service refuses everything HQ asks of it until someone
// changes something, or until a limit clears: which one, why, and since when.
// It's noted at the first refusal and cleared by the next success, so nobody
// has to say it's fixed. One email or event refused, a service that's down and
// "too fast" aren't this: HQ tries those again by itself.
//
// While a Google account is refused, its work waits and one piece of it asks
// again, at growing intervals. Work that waits doesn't fail, so nothing else
// would bring HQ back to it: each next time to ask is booked as a job.

/** What can stop, and the reasons each can stop for. */
const REASONS = {
  /** HQ's own sign-in details at Google, which all its accounts use. */
  client: ["refused", "deleted", "missing"],
  sending: ["sign-in", "gmail-off", "not-allowed", "limit", "permission"],
  calendar: [
    "sign-in",
    "not-allowed",
    "limit-events",
    "limit-invitations",
    "limit-sharing",
    "limit-calendars",
  ],
  files: ["sign-in", "not-allowed", "storage-full", "drive-full"],
  /** QStash, which carries out background jobs. */
  jobs: ["token-refused"],
} as const;

export type Service = keyof typeof REASONS;
export type StopReason = (typeof REASONS)[Service][number];
export type Stop = {
  service: Service;
  reason: StopReason;
  /** The first refusal with nothing accepted after it. */
  since: Date;
};

export const isLimit = (reason: StopReason) => reason.startsWith("limit");

/** Whether whatever is asked is refused. The other reasons only stop some of it. */
export const stopsEverything = (reason: StopReason) =>
  !isLimit(reason) &&
  !["permission", "storage-full", "drive-full"].includes(reason);

const keyOf = (service: Service, reason: StopReason) =>
  `${STOPPED_KEY}${service}:${reason}`;

/** Which of these services are stopped. */
export async function stopsOf(
  db: Database,
  services: readonly Service[],
): Promise<Stop[]> {
  const rows = await db
    .select({ key: rateLimits.key, since: rateLimits.lastRequest })
    .from(rateLimits)
    .where(
      inArray(
        rateLimits.key,
        services.flatMap((s) => REASONS[s].map((r) => keyOf(s, r))),
      ),
    )
    .orderBy(rateLimits.lastRequest);
  return rows.map(({ key, since }) => {
    const [service, reason] = key.slice(STOPPED_KEY.length).split(":");
    return {
      service: service as Service,
      reason: reason as StopReason,
      since: new Date(since),
    };
  });
}

/**
 * Notes a refusal, and books when to ask again. True when nothing like it was
 * noted for the service before. `asked` when this was the one that asked again
 * (mayAsk): the rest are refused beside it, and change nothing.
 */
export async function noteStopped(
  db: Database,
  service: Service,
  reason: StopReason,
  { asked = false } = {},
): Promise<boolean> {
  const key = keyOf(service, reason);
  let isNew = false;
  // Refused for another reason than before: it has been stopped all along.
  const others = REASONS[service].filter(
    (r) => r !== reason && stopsEverything(r) && stopsEverything(reason),
  );
  const changed =
    others.length === 0
      ? []
      : await db
          .update(rateLimits)
          .set({ key })
          .where(
            and(
              inArray(
                rateLimits.key,
                others.map((r) => keyOf(service, r)),
              ),
              ne(rateLimits.key, key),
            ),
          )
          .returning({ id: rateLimits.id });
  if (changed.length === 0) {
    const noted = await db
      .insert(rateLimits)
      .values({
        id: crypto.randomUUID(),
        key,
        count: 1,
        lastRequest: now().getTime(),
      })
      .onConflictDoNothing()
      .returning({ id: rateLimits.id });
    isNew = noted.length > 0;
  }
  // QStash can't be asked to come back while it's what refuses. Each delivery
  // asks it instead (stopped-jobs.ts).
  if (stopsEverything(reason) && service !== "jobs" && (isNew || asked)) {
    await bookAsk(db, service, { again: asked });
  }
  return isNew;
}

/**
 * The service accepted something, so what it refused before is over: all of it,
 * or these reasons. Answers whether anything was.
 */
export async function clearStopped(
  db: Database,
  service: Service,
  reasons: readonly StopReason[] = REASONS[service],
): Promise<boolean> {
  if (reasons.length === 0) return false;
  const over = await db
    .delete(rateLimits)
    .where(
      inArray(
        rateLimits.key,
        reasons.map((r) => keyOf(service, r)),
      ),
    )
    .returning({ id: rateLimits.id });
  if (over.length > 0 && reasons.some(stopsEverything)) {
    await db.delete(rateLimits).where(eq(rateLimits.key, askKey(service)));
  }
  return over.length > 0;
}

// ---- Asking again

/** The outbox kind that asks a service again at its time. */
export const ASK_AGAIN_KIND = "ask-again";

// One row for each service: `lastRequest` holds when to ask next, and `count`
// how many times asking was refused.
const askKey = (service: Service) => `asked-while-stopped|${service}`;

/** As for Gmail's limit: most odd refusals are over by the first. */
const WAITS_MS = [15, 30, 60, 120].map((minutes) => minutes * 60 * 1000);

/** Longer than one call to Google can take, its waits included. */
const ASKING_MS = 3 * 60 * 1000;

/**
 * Whether this piece of work may ask a stopped service whether it still is:
 * once its time has come, and one at a time. Whoever may has to say how it
 * went, with noteStopped, clearStopped or askLater.
 */
export async function mayAsk(db: Database, service: Service): Promise<boolean> {
  const at = now().getTime();
  const key = askKey(service);
  const lastRequest = at + ASKING_MS;
  const due = await db
    .update(rateLimits)
    .set({ lastRequest })
    // The job booked for it can be called this long before its slot.
    .where(
      and(
        eq(rateLimits.key, key),
        lte(rateLimits.lastRequest, at + DUE_EARLY_MS),
      ),
    )
    .returning({ id: rateLimits.id });
  if (due.length > 0) return true;
  // Nobody has asked for so long that the daily cleaning took its row.
  const first = await db
    .insert(rateLimits)
    .values({ id: crypto.randomUUID(), key, count: 1, lastRequest })
    .onConflictDoNothing()
    .returning({ id: rateLimits.id });
  return first.length > 0;
}

/** Gives the turn back without having asked. */
export async function letOthersAsk(db: Database, service: Service) {
  await db
    .update(rateLimits)
    .set({ lastRequest: now().getTime() })
    .where(eq(rateLimits.key, askKey(service)));
}

/** It was asked and didn't say either way, such as while it's down. */
export async function askLater(db: Database, service: Service) {
  const stops = await stopsOf(db, [service]);
  if (stops.some((s) => stopsEverything(s.reason))) {
    await bookAsk(db, service, { again: false });
  }
}

async function bookAsk(
  db: Database,
  service: Service,
  { again }: { again: boolean },
): Promise<void> {
  const key = askKey(service);
  const [row] = await db
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(eq(rateLimits.key, key));
  const count = Math.max(1, (row?.count ?? 0) + (again ? 1 : 0));
  const wait = WAITS_MS[Math.min(count, WAITS_MS.length) - 1]!;
  const due = slotFor("deadline", new Date(now().getTime() + wait));
  const values = { count, lastRequest: due.getTime() };
  await db
    .insert(rateLimits)
    .values({ id: crypto.randomUUID(), key, ...values })
    .onConflictDoUpdate({ target: rateLimits.key, set: values });
  await scheduleJob(db, getQStash(), {
    key: `${ASK_AGAIN_KIND}:${service}:${due.toISOString()}`,
    kind: ASK_AGAIN_KIND,
    payload: { service },
    timing: "deadline",
    due,
  });
}
