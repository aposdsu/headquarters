import { and, inArray, isNull } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import {
  credits,
  eventCheckIns,
  eventGuests,
  eventSignUps,
  eventWaitlist,
} from "./db/schema.ts";

/**
 * Which of these events have participants: a sign-up, someone on the waiting
 * list, a guest, a check-in or credit given. A cancelled sign-up doesn't count.
 */
export async function withParticipants(
  db: Database,
  eventIds: string[],
): Promise<Set<string>> {
  if (!eventIds.length) return new Set();
  const [signUps, waiting, guests, checkIns, given] = await Promise.all([
    db
      .select({ id: eventSignUps.eventId })
      .from(eventSignUps)
      .where(
        and(
          inArray(eventSignUps.eventId, eventIds),
          isNull(eventSignUps.cancelledAt),
        ),
      ),
    db
      .select({ id: eventWaitlist.eventId })
      .from(eventWaitlist)
      .where(inArray(eventWaitlist.eventId, eventIds)),
    db
      .select({ id: eventGuests.eventId })
      .from(eventGuests)
      .where(inArray(eventGuests.eventId, eventIds)),
    db
      .select({ id: eventCheckIns.eventId })
      .from(eventCheckIns)
      .where(inArray(eventCheckIns.eventId, eventIds)),
    db
      .select({ id: credits.eventId })
      .from(credits)
      .where(inArray(credits.eventId, eventIds)),
  ]);
  return new Set(
    [...signUps, ...waiting, ...guests, ...checkIns, ...given].flatMap((r) =>
      r.id ? [r.id] : [],
    ),
  );
}
