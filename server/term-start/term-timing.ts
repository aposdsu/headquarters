import { scheduledJob, termStarts, terms } from "../db/schema.ts";
import { chapterTimeOnDay, chapterToday } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { now } from "../clock.ts";
import { getQStash } from "../jobs/qstash.ts";
import { and, isNull, like, ne, sql } from "drizzle-orm";
import { timeJob } from "../jobs/schedule.ts";

// Starting a term. Statuses, positions, given roles and requirements are kept
// a term at a time, so a new term is empty and nobody could work on its first
// day. HQ carries them over from the term before it, once, just before
// midnight the night before.
//
// It only ever touches a term that was settled for it: one created while the
// switch is on for everyone, or one ahead when the switch went on, which
// whoever turned it on chose to carry over. One that had begun or was current
// then, or that they chose to leave, is left alone for good, whatever its
// dates, mark or holders become.

export const KIND = "term-start";

export type Term = typeof terms.$inferSelect;
export type Because = NonNullable<
  (typeof termStarts.$inferSelect)["carriedBecause"]
>;

/** 11:45 pm on the day before its first day, in the chapter's time zone. */
export const nightBefore = (term: Pick<Term, "startsOn">, timeZone: string) =>
  new Date(
    chapterTimeOnDay(term.startsOn, timeZone, 23, -1).getTime() + 45 * 60_000,
  );

// A job may be called a moment before its slot.
const EARLY_MS = 60 * 1000;

/** Its night has come, and it isn't over. */
export async function isDue(db: Database, term: Term): Promise<boolean> {
  const { timeZone } = await getChapterSettings(db);
  return (
    nightBefore(term, timeZone).getTime() <= now().getTime() + EARLY_MS &&
    term.endsOn >= chapterToday(timeZone)
  );
}

/**
 * Times the term's job, or takes it away. Each night has its own, so one that
 * has run for another night isn't touched.
 */
export async function timeStart(
  tx: Database,
  termId: string,
  due: Date | null,
  qstash = getQStash(),
) {
  const key = `${KIND}:${termId}:${due?.getTime()}`;
  await tx
    .delete(scheduledJob)
    .where(
      and(
        like(scheduledJob.key, `${KIND}:${termId}:%`),
        ne(scheduledJob.key, key),
        isNull(scheduledJob.queuedAt),
      ),
    );
  if (!due) return;
  await timeJob(tx, qstash, {
    key,
    kind: KIND,
    payload: { termId },
    timing: "deadline",
    due,
  });
}

/**
 * Moves the starts already booked, after the chapter's time zone changed. One
 * whose night has come there keeps its old time, and the daily check starts it
 * if that comes first.
 */
export async function moveTermStarts(tx: Database): Promise<void> {
  const { timeZone } = await getChapterSettings(tx);
  const booked = await tx
    .select({
      id: terms.id,
      startsOn: terms.startsOn,
      runAt: scheduledJob.runAt,
    })
    .from(terms)
    .innerJoin(
      scheduledJob,
      and(
        sql`${scheduledJob.key} like ${`${KIND}:`}::text || ${terms.id}::text || ':%'`,
        isNull(scheduledJob.queuedAt),
      ),
    );
  for (const term of booked) {
    const due = nightBefore(term, timeZone);
    if (due <= now() || due.getTime() === term.runAt.getTime()) continue;
    // Handed over once the change is committed (sweep-schedule.ts).
    await timeStart(tx, term.id, due, null);
  }
}
