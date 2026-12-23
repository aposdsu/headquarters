import { eq, sql } from "drizzle-orm";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { rateLimits } from "./db/schema.ts";

// A limit on tries for HQ's own actions, counted in the table Better Auth
// keeps its limits in, so every server shares the counts.

/** Takes one of the tries allowed in the time given; false when none are left. */
export async function takeTry(
  db: Database,
  key: string,
  { max, seconds }: { max: number; seconds: number },
): Promise<boolean> {
  const at = now().getTime();
  const over = sql`${rateLimits.lastRequest} <= ${at - seconds * 1000}`;
  const [row] = await db
    .insert(rateLimits)
    .values({ id: crypto.randomUUID(), key, count: 1, lastRequest: at })
    .onConflictDoUpdate({
      target: rateLimits.key,
      // One statement, so tries sent at once are each counted.
      set: {
        count: sql`case when ${over} then 1 else ${rateLimits.count} + 1 end`,
        // Past the limit, trying again doesn't make the wait longer.
        lastRequest: sql`case when ${over} or ${rateLimits.count} < ${max} then ${at}::bigint else ${rateLimits.lastRequest} end`,
      },
    })
    .returning({ count: rateLimits.count });
  return row!.count <= max;
}

/** Gives back a try that turned out not to count. */
export async function giveTryBack(db: Database, key: string): Promise<void> {
  await db
    .update(rateLimits)
    .set({ count: sql`greatest(${rateLimits.count} - 1, 0)` })
    .where(eq(rateLimits.key, key));
}
