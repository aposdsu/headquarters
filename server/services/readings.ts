import { inArray } from "drizzle-orm";
import { now } from "../clock.ts";
import { readUsage, type Usage } from "../database-hours.ts";
import type { Database } from "../db/index.ts";
import { serviceReadings } from "../db/schema.ts";
import { logError } from "../log.ts";
import { outsideFetch } from "../mocks/outside.ts";
import type { ServiceSlug } from "./list.ts";
import { readNow } from "./read.ts";
import type { Read, Reading } from "./reading.ts";

// The services' last answers, and the one rule about asking again: a visit
// doesn't ask a service that answered in the last 30 seconds, so pressing
// through the menu doesn't use up its limit. Refresh always asks. Nothing here
// runs on a timer; a page asks when it's opened, when someone comes back to it,
// and on Refresh.

export const FRESH_MS = 30_000;
/** Longer than any one service's own limit, so a page never waits forever. */
const READ_TIMEOUT_MS = 15_000;

type Env = Record<string, string | undefined>;
type Deps = { db: Database; env?: Env; force?: boolean };

/** The last answer each of these services gave, by its address. */
export async function lastReadings(
  db: Database,
  slugs: readonly string[],
): Promise<Map<string, { at: Date; value: unknown }>> {
  if (slugs.length === 0) return new Map();
  const rows = await db
    .select()
    .from(serviceReadings)
    .where(inArray(serviceReadings.service, [...slugs]));
  return new Map(
    rows.map((r) => [r.service, { at: r.readAt, value: r.reading }]),
  );
}

async function keep(db: Database, key: string, value: unknown, at: Date) {
  await db
    .insert(serviceReadings)
    .values({ service: key, readAt: at, reading: value })
    .onConflictDoUpdate({
      target: serviceReadings.service,
      set: { readAt: at, reading: value },
    });
}

/**
 * `read`'s answer, or the one kept from the last 30 seconds unless `force`.
 * A failure is never kept, so the next visit asks again.
 */
async function keptOrRead<T>(
  db: Database,
  key: string,
  read: () => Promise<T>,
  { force = false, revive = (v: unknown) => v as T } = {} as {
    force?: boolean;
    revive?: (value: unknown) => T;
  },
): Promise<{ at: Date; value: T }> {
  if (!force) {
    const kept = (await lastReadings(db, [key])).get(key);
    if (kept && now().getTime() - kept.at.getTime() < FRESH_MS)
      return { at: kept.at, value: revive(kept.value) };
  }
  const at = now();
  const value = await read();
  await keep(db, key, value, at);
  return { at, value };
}

const neonFetch = (env: Env) => (env.NEON_API_URL ? fetch : outsideFetch);

/**
 * Neon's usage, kept like a service's answer under its own name, so any page
 * that shows it can use the same 30 seconds and ask Neon once between them.
 */
export async function neonUsage(
  db: Database,
  env: Env = process.env,
  force = false,
): Promise<Usage> {
  const { value } = await keptOrRead(
    db,
    "neon-usage",
    async () => {
      const usage = await readUsage(neonFetch(env), env);
      return { ...usage, periodStart: usage.periodStart.toISOString() };
    },
    {
      force,
      revive: (v) => v as Omit<Usage, "periodStart"> & { periodStart: string },
    },
  );
  return { ...value, periodStart: new Date(value.periodStart) };
}

/** Neon's last kept usage whatever its age, or null when none was ever kept. */
export async function lastNeonUsage(db: Database): Promise<Usage | null> {
  const kept = (await lastReadings(db, ["neon-usage"])).get("neon-usage");
  if (!kept) return null;
  const value = kept.value as Omit<Usage, "periodStart"> & {
    periodStart: string;
  };
  return { ...value, periodStart: new Date(value.periodStart) };
}

function withinTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("No answer in time.")),
        READ_TIMEOUT_MS,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

/** One service's reading: kept, or asked now. "no-answer" when it didn't answer. */
export async function readService(
  slug: ServiceSlug,
  { db, env = process.env, force = false }: Deps,
): Promise<Read> {
  try {
    const { at, value } = await keptOrRead<Reading>(
      db,
      slug,
      () =>
        withinTime(
          readNow(slug, {
            db,
            env,
            now: now(),
            neonUsage: () => neonUsage(db, env, force),
            neonFetch: neonFetch(env),
          }),
        ),
      { force },
    );
    return { slug, at: at.toISOString(), reading: value };
  } catch (error) {
    logError(`Reading ${slug} for the Services pages`, error);
    return { slug, at: now().toISOString(), reading: { kind: "no-answer" } };
  }
}
