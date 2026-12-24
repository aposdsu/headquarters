import { and, eq, inArray, lt, notLike, sql } from "drizzle-orm";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { rateLimits } from "./db/schema.ts";
import type { DailyTask } from "./jobs/handlers.ts";

// Limits on tries, counted in one table, so every server shares the counts.

/** The tries `key` allows in the time given, which runs from the first of them. */
export type Limit = { key: string; max: number; seconds: number };

/** No limit's time is longer, so a count this old is over. */
export const LONGEST_SECONDS = 24 * 60 * 60;

/** Takes `tries` of those allowed in the time given; false when fewer are left. */
export async function takeTry(
  db: Database,
  key: string,
  { max, seconds }: Omit<Limit, "key">,
  tries = 1,
): Promise<boolean> {
  if (tries > max) return false;
  const at = now().getTime();
  const over = sql`${rateLimits.lastRequest} <= ${at - seconds * 1000}`;
  const taken = await db
    .insert(rateLimits)
    .values({ id: crypto.randomUUID(), key, count: tries, lastRequest: at })
    .onConflictDoUpdate({
      target: rateLimits.key,
      // One statement, so tries sent at once are each counted.
      set: {
        count: sql`case when ${over} then ${tries}::integer else ${rateLimits.count} + ${tries}::integer end`,
        // When the first one was. Were it the last, an address many people
        // share would never stop adding up.
        lastRequest: sql`case when ${over} then ${at}::bigint else ${rateLimits.lastRequest} end`,
      },
      // A refused try isn't counted, so it never makes the wait longer.
      setWhere: sql`${over} or ${rateLimits.count} + ${tries}::integer <= ${max}`,
    })
    .returning({ id: rateLimits.id });
  return taken.length > 0;
}

/** Gives back tries that turned out not to count. */
export async function giveTryBack(
  db: Database,
  key: string,
  tries = 1,
): Promise<void> {
  await db
    .update(rateLimits)
    .set({ count: sql`greatest(${rateLimits.count} - ${tries}::integer, 0)` })
    .where(eq(rateLimits.key, key));
}

/** Takes `tries` from every limit or from none; the first with too few left, if any. */
export async function takeTries(
  db: Database,
  limits: readonly Limit[],
  tries = 1,
): Promise<Limit | undefined> {
  const taken: Limit[] = [];
  for (const limit of limits) {
    if (!(await takeTry(db, limit.key, limit, tries))) {
      await giveTriesBack(db, taken, tries);
      return limit;
    }
    taken.push(limit);
  }
  return undefined;
}

export async function giveTriesBack(
  db: Database,
  limits: readonly Limit[],
  tries = 1,
): Promise<void> {
  for (const { key } of limits) await giveTryBack(db, key, tries);
}

/** How many tries are left now: the fewest of any of the limits. */
export async function triesLeft(
  db: Database,
  limits: readonly Limit[],
): Promise<number> {
  const rows = await db
    .select()
    .from(rateLimits)
    .where(
      inArray(
        rateLimits.key,
        limits.map(({ key }) => key),
      ),
    );
  const at = now().getTime();
  return Math.min(
    ...limits.map(({ key, max, seconds }) => {
      const row = rows.find((r) => r.key === key);
      const over = !row || row.lastRequest <= at - seconds * 1000;
      return over ? max : Math.max(0, max - row.count);
    }),
  );
}

/** Rows that say something is refused, which end only when it works again. */
export const STOPPED_KEY = "stopped:";

/** Daily: drops the counts whose time is over. */
export const dropOldTries: DailyTask = async ({ db }) => {
  await db
    .delete(rateLimits)
    .where(
      and(
        lt(rateLimits.lastRequest, now().getTime() - LONGEST_SECONDS * 1000),
        notLike(rateLimits.key, `${STOPPED_KEY}%`),
      ),
    );
};
