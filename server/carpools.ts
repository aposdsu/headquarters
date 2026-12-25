import { and, asc, eq, like, sql } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import {
  eventCarRiders,
  eventCars,
  members,
  notifications,
} from "./db/schema.ts";
import { memberName, memberNameColumns } from "./members/name.ts";
import { allIn } from "./in-turn.ts";

// Carpools to an event: members signed up for it drive, with seats for
// riders, and others take a seat.

export type Car = {
  driverId: string;
  seats: number;
  seatsLeft: number;
  leavingFrom: string | null;
  /** Minutes after midnight on the chapter's clock. */
  leavingAt: number | null;
  /** In the order they took their seats. */
  riderIds: string[];
};

/**
 * Why the event's carpools can't change anymore, or null while they can. Closing
 * settles who drove, and nobody needs a ride to a cancelled event.
 */
export function carpoolsOver(event: {
  cancelled: unknown;
  closedAt: Date | null;
}): string | null {
  // Placeholder copy below, not yet worded by the designer.
  if (event.cancelled) {
    return "This event was cancelled, so its carpools can't be changed.";
  }
  if (event.closedAt) {
    return "This event is closed, so its carpools can't be changed.";
  }
  return null;
}

/** The event's cars, in the order their drivers offered. */
export async function listCars(db: Database, eventId: string): Promise<Car[]> {
  const [cars, riders] = await allIn(db, [
    async () =>
      db
        .select()
        .from(eventCars)
        .where(eq(eventCars.eventId, eventId))
        .orderBy(asc(eventCars.createdAt), asc(eventCars.driverId)),
    async () =>
      db
        .select({
          memberId: eventCarRiders.memberId,
          driverId: eventCarRiders.driverId,
        })
        .from(eventCarRiders)
        .where(eq(eventCarRiders.eventId, eventId))
        .orderBy(asc(eventCarRiders.createdAt), asc(eventCarRiders.memberId)),
  ]);
  return cars.map((c) => {
    const riderIds = riders
      .filter((r) => r.driverId === c.driverId)
      .map((r) => r.memberId);
    return {
      driverId: c.driverId,
      seats: c.seats,
      seatsLeft: Math.max(0, c.seats - riderIds.length),
      leavingFrom: c.leavingFrom,
      leavingAt: c.leavingAt,
      riderIds,
    };
  });
}

/** Who stopped driving the member, when they've lost their seat and have no other. */
export async function droppedBy(
  db: Database,
  eventId: string,
  memberId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ by: eventCarRiders.droppedById })
    .from(eventCarRiders)
    .where(
      and(
        eq(eventCarRiders.eventId, eventId),
        eq(eventCarRiders.memberId, memberId),
      ),
    );
  return row?.by ?? null;
}

/** What riders call a driver whose account was deleted: HQ doesn't keep the name there. */
export const UNNAMED_DRIVER = "Your driver";

/** The driver who stopped, as their riders are told. */
export async function stoppedDriverName(
  db: Database,
  driverId: string,
): Promise<string> {
  const [row] = await db
    .select({ ...memberNameColumns, deletedAt: members.deletedAt })
    .from(members)
    .where(eq(members.id, driverId));
  return row && !row.deletedAt ? memberName(row) : UNNAMED_DRIVER;
}

/**
 * Takes a driver's name out of what their riders were told when they stopped,
 * once their account is deleted. A push or email still to go reads the same
 * words.
 */
export async function forgetStoppedDriver(tx: Database, driverId: string) {
  await tx
    .update(notifications)
    .set({
      parts: sql`jsonb_set(${notifications.parts}, '{0,text}', to_jsonb(${UNNAMED_DRIVER}::text))`,
    })
    .where(
      and(
        eq(notifications.kind, "driver-stopped"),
        like(notifications.key, `driver-stopped:%:${driverId}:%`),
      ),
    );
}

/**
 * Where the member stands, as the event page's Carpools row says it:
 * driving, riding with someone, dropped by a driver, or not in a car.
 */
export type Standing =
  | { kind: "driving"; seatsLeft: number }
  | { kind: "riding"; driverId: string }
  | { kind: "dropped" }
  | { kind: "none"; cars: number; seatsLeft: number };

export function standingOf(
  cars: Car[],
  memberId: string,
  dropped: string | null,
): Standing {
  const driving = cars.find((c) => c.driverId === memberId);
  if (driving) return { kind: "driving", seatsLeft: driving.seatsLeft };
  const riding = cars.find((c) => c.riderIds.includes(memberId));
  if (riding) return { kind: "riding", driverId: riding.driverId };
  if (dropped) return { kind: "dropped" };
  return {
    kind: "none",
    cars: cars.length,
    seatsLeft: cars.reduce((n, c) => n + c.seatsLeft, 0),
  };
}

/** "1 seat", "3 seats". */
export function seatWords(n: number): string {
  return `${n} ${n === 1 ? "seat" : "seats"}`;
}

/** The second line of the event page's Carpools row. */
export function standingLine(s: Standing, driverName: string | null): string {
  switch (s.kind) {
    case "driving":
      return `You're driving · ${seatWords(s.seatsLeft)} left`;
    case "riding":
      return `You're riding with ${driverName ?? "a driver"}`;
    case "dropped":
      return "You don't have a seat";
    case "none":
      return s.cars === 0
        ? "No one's driving yet"
        : `${s.cars} ${s.cars === 1 ? "car" : "cars"} · ${seatWords(s.seatsLeft)} left`;
  }
}
