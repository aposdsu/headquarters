import { eq, sql } from "drizzle-orm";
import { now, pause } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { rateLimits } from "../db/schema.ts";
import { usesFakeGoogle } from "../google/urls.ts";
import { stopIfOutOfTime } from "../jobs/outbox.ts";
import { turnFor, type Turn } from "../jobs/priority.ts";

// Gmail lets one account send about 60 emails a minute (6,000 quota units, 100
// an email). Every delivery takes turns through one row, so together they stay
// under it whatever is sending.

const KEY = "gmail-sending";

/** One turn every this long: 45 a minute, which leaves room for the rest. */
const TURN_MS = Math.ceil(60_000 / 45);

// How many turns ahead of that pace each may go. Invitations keep the row far
// enough ahead that other emails wait while any are going out, and one that
// someone is waiting for goes ahead of both: up to 10 at once, so never more
// than 55 emails in a minute.
const AHEAD: Record<Turn, number> = { "at-once": 9, invitation: 2, rest: 0 };

/**
 * Whether emails take turns: always with the real Gmail. A server running on
 * the fake Google has no limit to keep to, and tests would wait for nothing.
 */
export const takesTurns = (env?: Record<string, string | undefined>) =>
  !usesFakeGoogle(env);

// Nobody takes a turn further ahead than 10 of them. A stored one a minute past
// that, more than two servers' clocks differ by, came from a clock that was
// wrong and starts again from now, so no wait is ever longer.
const FURTHEST_MS = (AHEAD["at-once"] + 1) * TURN_MS + 60_000;

/** Takes a turn at `at` and answers 0, or how long to wait before asking again. */
async function takeTurn(db: Database, turn: Turn, at: number): Promise<number> {
  const latest = at + AHEAD[turn] * TURN_MS;
  const wrong = sql`${rateLimits.lastRequest} > ${at + FURTHEST_MS}::bigint`;
  // `lastRequest` holds when the turns taken so far run out. One statement, so
  // two deliveries never take the same turn.
  const [taken] = await db
    .insert(rateLimits)
    .values({
      id: crypto.randomUUID(),
      key: KEY,
      count: 1,
      lastRequest: at + TURN_MS,
    })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        lastRequest: sql`case when ${wrong} then ${at}::bigint else greatest(${rateLimits.lastRequest}, ${at}::bigint) end + ${TURN_MS}`,
      },
      setWhere: sql`${rateLimits.lastRequest} <= ${latest}::bigint or ${wrong}`,
    })
    .returning({ id: rateLimits.id });
  if (taken) return 0;
  const [row] = await db
    .select({ until: rateLimits.lastRequest })
    .from(rateLimits)
    .where(eq(rateLimits.key, KEY));
  return Math.max(1, (row?.until ?? at) - latest);
}

/**
 * Waits until an email of this kind may be sent. When that's later than this
 * delivery can run, its row stops here and carries on in the next one.
 */
export async function waitForTurn(
  db: Database,
  emailKind: string,
  sleep: (ms: number) => Promise<void> = pause,
): Promise<void> {
  const turn = turnFor(emailKind);
  // Time has passed by at least as much as was waited, so this ends even when
  // a test holds the clock still.
  let at = now().getTime();
  for (;;) {
    const wait = await takeTurn(db, turn, at);
    if (wait === 0) return;
    stopIfOutOfTime(wait);
    await sleep(wait);
    at = Math.max(at + wait, now().getTime());
  }
}
