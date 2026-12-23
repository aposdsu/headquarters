import { and, desc, like, ne, sql } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { rateLimits } from "../db/schema.ts";
import {
  GoogleDailyLimit,
  GoogleUnavailable,
  type GoogleLimit,
} from "../google/client.ts";
import { deliverSoon, DUE_EARLY_MS, type Handler } from "../jobs/outbox.ts";
import { getQStash } from "../jobs/qstash.ts";
import { scheduleJob } from "../jobs/schedule.ts";
import { slotFor } from "../jobs/slots.ts";

// Gmail has said it takes no more email for now. That can last a few minutes
// or several hours, over a rolling day of its own, and nothing says when it's
// over. So one email tries again at growing intervals, the most urgent first,
// while the rest wait, and once one goes through they all do.

/** The outbox kind that wakes a delivery when it's time to try again. */
export const EMAIL_LIMIT_KIND = "email-limit-retry";

// One row for each kind of limit: `lastRequest` holds when to try next, and
// `count` how many tries were refused.
const KEY = "gmail-limit:";
const isLimit = like(rateLimits.key, `${KEY}%`);

// Gmail's page asks for growing waits. The first is a slot away, and a few
// hours' limit is noticed within two of its end.
const WAITS_MS = [15, 30, 60, 120].map((minutes) => minutes * 60 * 1000);

export type EmailLimit = {
  kind: GoogleLimit;
  /** When HQ asks Gmail again. Past, it's any email's turn to ask. */
  nextTry: Date;
};

/** The limit Gmail last named, until an email goes through. */
export async function emailLimit(db: Database): Promise<EmailLimit | null> {
  const [row] = await db
    .select({ key: rateLimits.key, nextTry: rateLimits.lastRequest })
    .from(rateLimits)
    .where(isLimit)
    .orderBy(desc(rateLimits.lastRequest))
    .limit(1);
  return row
    ? {
        kind: row.key.slice(KEY.length) as GoogleLimit,
        nextTry: new Date(row.nextTry),
      }
    : null;
}

/**
 * Whether emails wait rather than ask. The job booked for the next try can be
 * called a moment before its slot, and it's the only one there is, so that
 * counts as the slot's own.
 */
export const isHolding = ({ nextTry }: EmailLimit) =>
  nextTry.getTime() > now().getTime() + DUE_EARLY_MS;

/** The same while the emails wait, for a screen: null once it's time to ask again. */
export async function emailsHeld(db: Database): Promise<EmailLimit | null> {
  const limit = await emailLimit(db);
  return limit && limit.nextTry > now() ? limit : null;
}

/** Which limit an error is about, or null when it's about something else. */
export function limitIn(
  error: unknown,
): { kind: GoogleLimit; retryAt: Date | null; answer: string } | null {
  if (error instanceof GoogleDailyLimit) return error;
  // Still too fast after the short waits, as when the account has moved too
  // much data: Gmail says that can last hours too.
  return error instanceof GoogleUnavailable && error.status < 500
    ? { kind: "speed", retryAt: error.retryAt, answer: error.answer }
    : null;
}

/**
 * Holds emails after Gmail refused one for a limit, and books the next try.
 * Answers when that is, and whether the limit is new. Two refusals at once
 * count as one, and one that comes while emails are held changes nothing.
 */
export async function holdEmails(
  db: Database,
  { kind, retryAt }: { kind: GoogleLimit; retryAt: Date | null },
): Promise<{ until: Date; isNew: boolean }> {
  const at = now().getTime();
  const before = await emailLimit(db);
  if (before && isHolding(before)) {
    return { until: before.nextTry, isNew: false };
  }
  await db
    .delete(rateLimits)
    .where(and(isLimit, ne(rateLimits.key, KEY + kind)));
  // Later than the try that was just refused, even where the time Gmail gave is
  // in the same slot: that slot's job is used up.
  const earliest = before ? before.nextTry.getTime() + 1 : 0;
  const slot = (ms: number) =>
    slotFor("deadline", new Date(Math.max(ms, earliest))).getTime();
  // How long after the refusals so far, unless Gmail said when.
  const until = retryAt
    ? sql`${slot(retryAt.getTime())}::bigint`
    : sql`(case ${rateLimits.count} ${sql.join(
        WAITS_MS.slice(1).map(
          (wait, i) => sql`when ${i + 1} then ${slot(at + wait)}::bigint`,
        ),
        sql` `,
      )} else ${slot(at + WAITS_MS.at(-1)!)}::bigint end)`;
  const [row] = await db
    .insert(rateLimits)
    .values({
      id: crypto.randomUUID(),
      key: KEY + kind,
      count: 1,
      lastRequest: slot(retryAt?.getTime() ?? at + WAITS_MS[0]!),
    })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: { count: sql`${rateLimits.count} + 1`, lastRequest: until },
      // Another delivery's refusal a moment ago has booked it already.
      setWhere: sql`${rateLimits.lastRequest} <= ${at + DUE_EARLY_MS}::bigint`,
    })
    .returning({ nextTry: rateLimits.lastRequest });
  const nextTry = row ? new Date(row.nextTry) : (await emailLimit(db))?.nextTry;
  // Another delivery's email went through at this moment and ended the limit,
  // so this refusal starts one of its own.
  if (!nextTry) return holdEmails(db, { kind, retryAt });
  await scheduleJob(db, getQStash(), {
    key: `${EMAIL_LIMIT_KIND}:${nextTry.toISOString()}`,
    kind: EMAIL_LIMIT_KIND,
    payload: {},
    timing: "deadline",
    due: nextTry,
  });
  return { until: nextTry, isNew: before?.kind !== kind };
}

/** An email went through, so the limit is over: the ones that waited go too. */
export async function releaseEmails(db: Database): Promise<void> {
  const over = await db
    .delete(rateLimits)
    .where(isLimit)
    .returning({ id: rateLimits.id });
  if (over.length > 0) await deliverSoon();
}

/** The delivery this wakes sends every waiting email, so there's nothing else to do. */
export const retryHeldEmails: Handler = async () => {};
