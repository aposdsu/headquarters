import type { Database } from "../db/index.ts";
import { rememberTerm, switchedOn, waitingToStart } from "../term-source.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import { termStarts, terms } from "../db/schema.ts";
import { and, asc, eq, gte, lte } from "drizzle-orm";
import { keepingAccessInStep } from "../messages/access.ts";
import { deliverSoon, queuedWorkIn } from "../jobs/outbox.ts";
import type { Handlers } from "../jobs/outbox.ts";
import { z } from "zod";
import type { DailyTask } from "../jobs/handlers.ts";
import { lockLastAdminCheck } from "../actions/define.ts";
import { startTerm } from "./start-term.ts";
import { KIND } from "./term-timing.ts";

/**
 * Starts this term, or with none named, any that includes today and hasn't
 * started. Each one is checked again as it starts.
 */
async function startDue(db: Database, termId?: string): Promise<void> {
  if (!(await switchedOn(db))) return;
  const { timeZone } = await getChapterSettings(db);
  const today = chapterToday(timeZone);
  const waiting = await db
    .select({ id: terms.id })
    .from(termStarts)
    .innerJoin(terms, eq(terms.id, termStarts.termId))
    .where(
      and(
        waitingToStart,
        gte(terms.endsOn, today),
        termId ? eq(terms.id, termId) : lte(terms.startsOn, today),
      ),
    )
    .orderBy(asc(terms.startsOn));
  for (const { id } of waiting) {
    const queued = await db.transaction(async (tx) => {
      await keepingAccessInStep(tx, () =>
        startTerm(tx, id, "night-before", null),
      );
      return queuedWorkIn(tx);
    });
    if (queued) await deliverSoon();
  }
}

/** The job the night before. It checks everything again, since plans change. */
export const termStartHandlers = (): Handlers => ({
  [KIND]: ({ payload, db }) =>
    startDue(db, z.object({ termId: z.uuid() }).parse(payload).termId),
});

/** The daily check: remembers the term today is in, and starts one that has begun and was missed. */
export const startDueTerms: DailyTask = async ({ db }) => {
  await db.transaction(async (tx) => {
    await lockLastAdminCheck(tx);
    await rememberTerm(tx);
  });
  await startDue(db);
};
