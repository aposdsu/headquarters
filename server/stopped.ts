import { and, eq, gt, inArray, isNull, like, lte } from "drizzle-orm";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { rateLimits, scheduledJob } from "./db/schema.ts";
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
// While a Google account is refused its work waits, and HQ asks again with a
// small read, at growing intervals. Work that waits doesn't fail, so nothing
// else would bring HQ back to it: each next time to ask is booked as a job.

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

/** How long after a service worked a refusal is first taken to be about the work. */
const RIGHT_AFTER_MS = 60 * 60 * 1000;

// Left for a while when a service works again: `lastRequest` holds when that
// was, and `count` since when it had been stopped, in seconds, or 0 once a
// change went through.
const wasKey = (service: Service) => `was-stopped|${service}`;

type Noted = {
  /** Nothing like it was noted for the service before. */
  isNew: boolean;
  /** It was stopped, worked, and refuses again, or refuses only what it did before. */
  isBack: boolean;
};

/**
 * Notes a refusal, and books when to ask again. `asked` when this was the one
 * that asked again (mayAsk): the rest are refused beside it, and change nothing.
 *
 * One change can be refused for ever while the account works: a read ends the
 * stop, that change brings it back, and everything behind it would wait again.
 * So with `aboutWork`, for a change that was refused, the next piece of work
 * may try at once when the stop comes back. If that's refused too, it's the
 * account, and the wait is longer than the last. A change that was
 * `refusedBefore` is known to be one of those, however long ago that was.
 */
export async function noteStopped(
  db: Database,
  service: Service,
  reason: StopReason,
  { asked = false, aboutWork = false, refusedBefore = false } = {},
): Promise<Noted> {
  const at = now().getTime();
  const everything = stopsEverything(reason);
  // Refused for another reason than before: it has been stopped all along.
  const others = everything
    ? REASONS[service].filter((r) => r !== reason && stopsEverything(r))
    : [];
  const before =
    others.length === 0
      ? []
      : await db
          .delete(rateLimits)
          .where(
            inArray(
              rateLimits.key,
              others.map((r) => keyOf(service, r)),
            ),
          )
          .returning({ since: rateLimits.lastRequest });
  const [was] = everything
    ? await db
        .select({ since: rateLimits.count })
        .from(rateLimits)
        .where(
          and(
            eq(rateLimits.key, wasKey(service)),
            gt(rateLimits.lastRequest, at - RIGHT_AFTER_MS),
          ),
        )
    : [];
  const since = Math.min(
    at,
    ...before.map((b) => b.since),
    ...(was?.since ? [was.since * 1000] : []),
  );
  const noted = await db
    .insert(rateLimits)
    .values({
      id: crypto.randomUUID(),
      key: keyOf(service, reason),
      count: 1,
      lastRequest: since,
    })
    .onConflictDoNothing()
    .returning({ id: rateLimits.id });
  const isFirst = noted.length > 0 && before.length === 0;
  const isRightAfter = isFirst && was !== undefined;
  const isBack = isRightAfter || (isFirst && aboutWork && refusedBefore);
  // QStash can't be asked to come back while it's what refuses. Each delivery
  // asks it instead (stopped-jobs.ts).
  if (everything && service !== "jobs") {
    if (asked || isRightAfter) await bookAsk(db, service, "longer");
    else if (isFirst) await bookAsk(db, service, "first");
    if (isBack && aboutWork) await setNextAsk(db, service, ANYONE);
  }
  return { isNew: isFirst && !isRightAfter, isBack };
}

/**
 * The service accepted something, so what it refused before is over: all of it,
 * or these reasons. `by` says what it accepted; an account connected again is
 * another, and nothing is remembered of the old. Answers whether anything was
 * over.
 */
export async function clearStopped(
  db: Database,
  service: Service,
  {
    reasons = REASONS[service],
    by,
  }: { reasons?: readonly StopReason[]; by: "read" | "change" | "connecting" },
): Promise<boolean> {
  if (by === "connecting") {
    await db
      .delete(rateLimits)
      .where(inArray(rateLimits.key, [askKey(service), wasKey(service)]));
  }
  if (reasons.length === 0) return false;
  const over = await db
    .delete(rateLimits)
    .where(
      inArray(
        rateLimits.key,
        reasons.map((r) => keyOf(service, r)),
      ),
    )
    .returning({ since: rateLimits.lastRequest });
  if (over.length === 0) return false;
  if (
    by !== "connecting" &&
    service !== "jobs" &&
    reasons.some(stopsEverything)
  ) {
    const values = {
      count:
        by === "read"
          ? Math.floor(Math.min(...over.map((o) => o.since)) / 1000)
          : 0,
      lastRequest: now().getTime(),
    };
    await db
      .insert(rateLimits)
      .values({ id: crypto.randomUUID(), key: wasKey(service), ...values })
      .onConflictDoUpdate({ target: rateLimits.key, set: values });
  }
  return true;
}

// ---- Asking again

/** The outbox kind that asks a service again at its time. */
export const ASK_AGAIN_KIND = "ask-again";

// One row for each service: `lastRequest` holds when to ask next, and `count`
// how many times asking was refused.
const askKey = (service: Service) => `asked-while-stopped|${service}`;

/** In place of a time: the next piece of work may try, whatever it is. */
const ANYONE = 0;

/** As for Gmail's limit: most odd refusals are over by the first. */
const WAITS_MS = [15, 30, 60, 120].map((minutes) => minutes * 60 * 1000);

/** Longer than one call to Google can take, its waits included. */
const ASKING_MS = 3 * 60 * 1000;

/**
 * Whether this call may ask a stopped service whether it still is, one at a
 * time: the small read made for it (`isRead`) once its time has come, and any
 * piece of work when noteStopped left it to the next. Whoever may has to say
 * how it went, with noteStopped, clearStopped or askLater.
 */
export async function mayAsk(
  db: Database,
  service: Service,
  { isRead }: { isRead: boolean },
): Promise<boolean> {
  const at = now().getTime();
  const key = askKey(service);
  const lastRequest = at + ASKING_MS;
  const due = await db
    .update(rateLimits)
    .set({ lastRequest })
    .where(
      and(
        eq(rateLimits.key, key),
        // The job booked for it can be called this long before its slot.
        isRead
          ? lte(rateLimits.lastRequest, at + DUE_EARLY_MS)
          : eq(rateLimits.lastRequest, ANYONE),
      ),
    )
    .returning({ id: rateLimits.id });
  if (due.length > 0) return true;
  if (!isRead) return false;
  // The daily cleaning took its row, or whoever noted the stop never made one.
  const first = await db
    .insert(rateLimits)
    .values({ id: crypto.randomUUID(), key, count: 1, lastRequest })
    .onConflictDoNothing()
    .returning({ id: rateLimits.id });
  return first.length > 0;
}

const setNextAsk = (db: Database, service: Service, lastRequest: number) =>
  db
    .update(rateLimits)
    .set({ lastRequest })
    .where(eq(rateLimits.key, askKey(service)));

/** Gives a piece of work's turn to the next, without having asked. */
export const letOthersAsk = (db: Database, service: Service) =>
  setNextAsk(db, service, ANYONE);

/** It was asked and didn't say either way, such as while it's down. */
export async function askLater(db: Database, service: Service) {
  const stops = await stopsOf(db, [service]);
  if (stops.some((s) => stopsEverything(s.reason))) {
    await bookAsk(db, service, "same");
  }
}

/** Books a time to ask where none is left, as when the server asking stopped. */
export async function askLaterIfNobodyWill(db: Database, service: Service) {
  const ahead = await db.$count(
    scheduledJob,
    and(
      like(scheduledJob.key, `${ASK_AGAIN_KIND}:${service}:%`),
      isNull(scheduledJob.queuedAt),
      gt(scheduledJob.runAt, now()),
    ),
  );
  if (ahead === 0) await askLater(db, service);
}

async function bookAsk(
  db: Database,
  service: Service,
  wait: "first" | "same" | "longer",
): Promise<void> {
  const key = askKey(service);
  const [row] = await db
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(eq(rateLimits.key, key));
  const count =
    wait === "first" || !row ? 1 : row.count + (wait === "longer" ? 1 : 0);
  const due = slotFor(
    "deadline",
    new Date(now().getTime() + WAITS_MS[Math.min(count, WAITS_MS.length) - 1]!),
  );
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
