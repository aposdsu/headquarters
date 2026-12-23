import { and, desc, eq, gte, isNotNull, isNull, lte, not } from "drizzle-orm";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import {
  chapterSettings,
  featureSwitches,
  terms,
  termStarts,
} from "./db/schema.ts";
import { defaultState, forcedSwitch } from "./features/check.ts";
import { termUsage } from "./term-records.ts";

// Which term a new one carries over: the one that includes today, or in a
// break, the one that last did. HQ remembers that one, in a chapter setting no
// form writes, and never works it out from the terms' dates again. It stays the
// one until another with records includes today, even if its own go.

const FEATURE = "start-a-term";
const LAST_TERM = "lastTerm";

/**
 * Whether HQ starts terms by itself. It has to be on for everyone, because a
 * job has no member to check. Read each time, not from the list each server
 * keeps for a minute, so turning it off stops it at once.
 */
export async function switchedOn(db: Database): Promise<boolean> {
  const forced = forcedSwitch(FEATURE);
  if (forced !== null) return forced;
  const [row] = await db
    .select({ state: featureSwitches.state })
    .from(featureSwitches)
    .where(eq(featureSwitches.name, FEATURE));
  return (row?.state ?? defaultState()) === "everyone";
}

/** One HQ is to carry over, and hasn't yet. */
export const waitingToStart = and(
  isNotNull(termStarts.settledAt),
  isNull(termStarts.leftAloneBecause),
  isNull(termStarts.carriedAt),
)!;

type Named = { id: string; name: string };

/**
 * The latest term to have begun that has records. While HQ starts terms, one
 * still waiting for its own start is left out; while it doesn't, a term runs
 * however it was filled in. One with no records can be deleted, so it never
 * counts: it may have been added by mistake.
 */
async function latestBegun(
  db: Database,
  { includesToday }: { includesToday: boolean },
): Promise<Named | undefined> {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const begun = await db
    .select({ id: terms.id, name: terms.name })
    .from(terms)
    .leftJoin(termStarts, eq(termStarts.termId, terms.id))
    .where(
      and(
        lte(terms.startsOn, today),
        includesToday ? gte(terms.endsOn, today) : undefined,
        (await switchedOn(db)) ? not(waitingToStart) : undefined,
      ),
    )
    .orderBy(desc(terms.startsOn));
  for (const term of begun) {
    if ((await termUsage(db, term.id)).length) return term;
  }
  return undefined;
}

async function remembered(db: Database): Promise<string | undefined> {
  const [row] = await db
    .select({ id: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, LAST_TERM));
  return row?.id;
}

/**
 * The term the next start copies. "deleted" when the one remembered is gone,
 * and undefined when no term has begun yet. Before HQ has remembered any, the
 * latest that has begun.
 */
export async function termToCopy(
  db: Database,
): Promise<Named | "deleted" | undefined> {
  const running = await latestBegun(db, { includesToday: true });
  if (running) return running;
  const id = await remembered(db);
  if (id === undefined) return latestBegun(db, { includesToday: false });
  const [term] = await db
    .select({ id: terms.id, name: terms.name })
    .from(terms)
    .where(eq(terms.id, id));
  return term ?? "deleted";
}

/**
 * Remembers the term that includes today. Call it with the lock on who can
 * change permissions held, before anything that changes which term that is, and
 * once a term has started. As "Start a new term" goes on, `orLatest` settles it
 * in a break too.
 */
export async function rememberTerm(
  tx: Database,
  { orLatest = false } = {},
): Promise<void> {
  const term =
    (await latestBegun(tx, { includesToday: true })) ??
    (orLatest && (await remembered(tx)) === undefined
      ? await latestBegun(tx, { includesToday: false })
      : undefined);
  if (!term) return;
  await tx
    .insert(chapterSettings)
    .values({ name: LAST_TERM, value: term.id })
    .onConflictDoUpdate({
      target: chapterSettings.name,
      set: { value: term.id },
    });
}
