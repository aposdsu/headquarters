import { and, inArray, ne } from "drizzle-orm";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { rateLimits } from "./db/schema.ts";
import { STOPPED_KEY, takeTry } from "./rate-limit.ts";

// When an outside service refuses everything HQ asks of it until someone
// changes something, or until a limit clears: which one, why, and since when.
// It's noted at the first refusal and cleared by the next success, so nobody
// has to say it's fixed. One email or event refused, a service that's down and
// "too fast" aren't this: HQ tries those again by itself.

/** What can stop, and the reasons each can stop for. */
const REASONS = {
  /** HQ's own sign-in details at Google, which all its accounts use. */
  client: ["refused", "deleted", "missing"],
  sending: ["gmail-off", "not-allowed", "limit"],
  calendar: ["not-allowed", "limit"],
  files: ["not-allowed", "storage-full", "drive-full"],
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

/** While it's stopped, a service is asked this often, by one piece of work. */
const ASK_EVERY_SECONDS = 15 * 60;

const keysOf = (service: Service) =>
  REASONS[service].map((reason) => `${STOPPED_KEY}${service}:${reason}`);
const askKey = (service: Service) => `asked-while-stopped|${service}`;

/** Which of these services are stopped. */
export async function stopsOf(
  db: Database,
  services: readonly Service[],
): Promise<Stop[]> {
  const rows = await db
    .select({ key: rateLimits.key, since: rateLimits.lastRequest })
    .from(rateLimits)
    .where(inArray(rateLimits.key, services.flatMap(keysOf)));
  return rows.map(({ key, since }) => {
    const [service, reason] = key.slice(STOPPED_KEY.length).split(":");
    return {
      service: service as Service,
      reason: reason as StopReason,
      since: new Date(since),
    };
  });
}

/** Notes a refusal. True when nothing was noted for the service before. */
export async function noteStopped(
  db: Database,
  service: Service,
  reason: StopReason,
): Promise<boolean> {
  const key = `${STOPPED_KEY}${service}:${reason}`;
  // The work that comes next waits, rather than being refused as well.
  await mayAskAgain(db, service);
  // Refused for another reason than before: it has been stopped all along.
  const changed = await db
    .update(rateLimits)
    .set({ key })
    .where(
      and(inArray(rateLimits.key, keysOf(service)), ne(rateLimits.key, key)),
    )
    .returning({ id: rateLimits.id });
  if (changed.length > 0) return false;
  const noted = await db
    .insert(rateLimits)
    .values({
      id: crypto.randomUUID(),
      key,
      count: 1,
      lastRequest: now().getTime(),
    })
    .onConflictDoNothing()
    .returning({ id: rateLimits.id });
  return noted.length > 0;
}

/** The service accepted something, so it isn't stopped anymore. */
export async function clearStopped(
  db: Database,
  service: Service,
): Promise<void> {
  await db
    .delete(rateLimits)
    .where(inArray(rateLimits.key, [...keysOf(service), askKey(service)]));
}

/** Whether this piece of work may ask a stopped service whether it still is. */
export const mayAskAgain = (db: Database, service: Service) =>
  takeTry(db, askKey(service), { max: 1, seconds: ASK_EVERY_SECONDS });
