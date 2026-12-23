import {
  and,
  desc,
  eq,
  isNotNull,
  isNull,
  lt,
  lte,
  not,
  or,
} from "drizzle-orm";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import { terms, termStarts } from "./db/schema.ts";

// Which term a new one carries over. In a file of its own, for the start that
// copies it and for the check on who can change permissions.

/** One HQ is to carry over, and hasn't yet. */
export const waitingToStart = and(
  isNotNull(termStarts.settledAt),
  isNull(termStarts.leftAloneBecause),
  isNull(termStarts.carriedAt),
)!;

/**
 * The last term that has records: it has begun, or HQ started it. With a first
 * day, the last one before that; without, the one the next start copies, which
 * is never a term still waiting for its own.
 */
export async function lastWithRecords(
  db: Database,
  startsBefore?: string,
): Promise<{ id: string; name: string } | undefined> {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const [term] = await db
    .select({ id: terms.id, name: terms.name })
    .from(terms)
    .leftJoin(termStarts, eq(termStarts.termId, terms.id))
    .where(
      and(
        startsBefore === undefined
          ? or(isNull(termStarts.termId), not(waitingToStart))
          : lt(terms.startsOn, startsBefore),
        or(lte(terms.startsOn, today), isNotNull(termStarts.carriedAt)),
      ),
    )
    .orderBy(desc(terms.startsOn))
    .limit(1);
  return term;
}
