import { and, eq, inArray } from "drizzle-orm";
import {
  loadUpcomingEvents,
  type OwnEvent,
  type UpcomingEvent,
} from "./calendar-view.ts";
import type { Database } from "./db/index.ts";
import { eventCredits } from "./db/schema.ts";
import { requirementsById } from "./events.ts";
import type { Access } from "./permissions/check.ts";
import { formatDuration } from "../lib/duration.ts";

// What Home's two event blocks show: the next few events, with the credit
// each gives, and whether more are waiting behind "See all".

/** How many events a block shows before it links to the Events page. */
export const HOME_EVENTS_SHOWN = 5;

export type HomeEvent = UpcomingEvent & {
  /** What attending gives, such as "Service 3h"; null when it gives nothing. */
  credit: string | null;
  /** Where the member stands; null on an event they could sign up for. */
  standing: OwnEvent["standing"] | null;
  /** When the spot held for them runs out, while one is. */
  heldUntil: Date | null;
};

export type HomeEventList = { rows: HomeEvent[]; more: boolean };

/**
 * The events the member is signed up or waiting for, and the ones they can
 * sign up for. A held spot runs out, so those come first, soonest to end at the
 * top, and every one of them shows.
 */
export async function homeEvents(
  db: Database,
  access: Access,
): Promise<{ signedUp: HomeEventList; open: HomeEventList }> {
  const upcoming = await loadUpcomingEvents(db, access.memberId, access);
  const held = upcoming.signedUp
    .filter((e) => e.heldUntil)
    .sort((a, b) => a.heldUntil!.getTime() - b.heldUntil!.getTime());
  const own = [...held, ...upcoming.signedUp.filter((e) => !e.heldUntil)];
  const ownShown = Math.max(HOME_EVENTS_SHOWN, held.length);
  const credits = await creditLabels(db, [
    ...own.slice(0, ownShown),
    ...upcoming.open.slice(0, HOME_EVENTS_SHOWN),
  ]);
  const list = (
    events: (UpcomingEvent | OwnEvent)[],
    shown: number,
  ): HomeEventList => ({
    rows: events.slice(0, shown).map((e) => ({
      ...e,
      credit: credits.get(e.id) ?? null,
      standing: "standing" in e ? e.standing : null,
      heldUntil: "heldUntil" in e ? e.heldUntil : null,
    })),
    more: events.length > shown,
  });
  return {
    signedUp: list(own, ownShown),
    open: list(upcoming.open, HOME_EVENTS_SHOWN),
  };
}

/** Each event's main credit as a label: the requirement and its amount. */
async function creditLabels(db: Database, events: UpcomingEvent[]) {
  const labels = new Map<string, string>();
  if (events.length === 0) return labels;
  const credits = await db
    .select({
      eventId: eventCredits.eventId,
      requirementId: eventCredits.requirementId,
      amount: eventCredits.amount,
    })
    .from(eventCredits)
    .where(
      and(
        inArray(
          eventCredits.eventId,
          events.map((e) => e.id),
        ),
        eq(eventCredits.kind, "attending"),
        eq(eventCredits.position, 0),
      ),
    );
  const named = await requirementsById(
    db,
    credits.map((c) => c.requirementId),
  );
  for (const c of credits) {
    const requirement = named.get(c.requirementId);
    if (!requirement) continue;
    const amount =
      requirement.kind === "hours" ? formatDuration(c.amount) : `${c.amount}`;
    labels.set(c.eventId, `${requirement.name} ${amount}`);
  }
  return labels;
}
