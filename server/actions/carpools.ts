import { and, count, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { carpoolsOver, stoppedDriverName } from "../carpools.ts";
import type { Database } from "../db/index.ts";
import { eventCarRiders, eventCars, eventSignUps } from "../db/schema.ts";
import { canSeeEvent, getEvent } from "../events.ts";
import { sendNotification } from "../notifications/send.ts";
import { loadAccess } from "../permissions/check.ts";
import { lockEvent } from "../waitlist.ts";
import {
  defineAction,
  Forbidden,
  InvalidInput,
  NotFound,
  type Actor,
} from "./define.ts";

// Carpools: a member signed up for an event offers to drive with seats for
// riders, others signed up take a seat, and a driver can change their seats
// or stop, which tells their riders.

const FEATURE = "carpools";

export const SEAT_TAKEN = "That seat was just taken.";

const seats = z
  .number()
  .int()
  .min(1, "Enter at least 1 seat.")
  // Placeholder copy, not yet worded by the designer.
  .max(20, "Enter 20 seats or fewer.");

const trip = {
  leavingFrom: z
    .string()
    .trim()
    // Placeholder copy, not yet worded by the designer.
    .max(200, "Keep it to 200 characters.")
    .optional()
    .nullable(),
  leavingAt: z.number().int().min(0).max(1439).optional().nullable(),
};

/**
 * The event's title, refusing an event the member can't see as not found,
 * a member without a sign-up for it, and an event whose carpools are over. The
 * event's row stays locked, so it can't close with a car still changing.
 */
async function signedUpFor(
  tx: Database,
  actor: Actor,
  eventId: string,
): Promise<string> {
  await lockEvent(tx, eventId);
  const event = await getEvent(tx, eventId);
  if (!event) throw new NotFound("That event");
  const access = await loadAccess(tx, actor.memberId);
  if (!canSeeEvent(access, event)) throw new NotFound("That event");
  const [signUp] = await tx
    .select({ memberId: eventSignUps.memberId })
    .from(eventSignUps)
    .where(
      and(
        eq(eventSignUps.eventId, eventId),
        eq(eventSignUps.memberId, actor.memberId),
        isNull(eventSignUps.cancelledAt),
      ),
    );
  if (!signUp) throw new Forbidden();
  const over = carpoolsOver(event);
  if (over) throw new InvalidInput("", over);
  return event.title;
}

/** The driver's car, locked, so seats are counted once per change. */
async function lockCar(tx: Database, eventId: string, driverId: string) {
  const [car] = await tx
    .select()
    .from(eventCars)
    .where(
      and(eq(eventCars.eventId, eventId), eq(eventCars.driverId, driverId)),
    )
    .for("update");
  return car ?? null;
}

async function ridersIn(tx: Database, eventId: string, driverId: string) {
  const [{ n }] = await tx
    .select({ n: count() })
    .from(eventCarRiders)
    .where(
      and(
        eq(eventCarRiders.eventId, eventId),
        eq(eventCarRiders.driverId, driverId),
      ),
    );
  return n;
}

async function seatOf(tx: Database, eventId: string, memberId: string) {
  const [row] = await tx
    .select({ driverId: eventCarRiders.driverId })
    .from(eventCarRiders)
    .where(
      and(
        eq(eventCarRiders.eventId, eventId),
        eq(eventCarRiders.memberId, memberId),
      ),
    );
  return row?.driverId ?? null;
}

function audit(summary: string) {
  return (input: { eventId: string }, r: { title: string } | null) =>
    r && {
      summary,
      recordType: "event",
      recordId: input.eventId,
      recordName: r.title,
    };
}

export const offerToDrive = defineAction({
  name: "carpools.offer-to-drive",
  input: z.object({ eventId: z.uuid(), seats, ...trip }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const title = await signedUpFor(tx, actor, input.eventId);
    if (await seatOf(tx, input.eventId, actor.memberId)) {
      // Placeholder copy, not yet worded by the designer.
      throw new InvalidInput("", "Leave your car before you offer to drive.");
    }
    const [made] = await tx
      .insert(eventCars)
      .values({
        eventId: input.eventId,
        driverId: actor.memberId,
        seats: input.seats,
        leavingFrom: input.leavingFrom || null,
        leavingAt: input.leavingAt ?? null,
      })
      .onConflictDoNothing()
      .returning({ seats: eventCars.seats });
    if (!made) {
      // The same offer again is safe: a retry finds the car there. Another one,
      // from a second tab, would say seats are open that aren't.
      const car = await lockCar(tx, input.eventId, actor.memberId);
      const same =
        car?.seats === input.seats &&
        car.leavingFrom === (input.leavingFrom || null) &&
        car.leavingAt === (input.leavingAt ?? null);
      if (!same) {
        // Placeholder copy, not yet worded by the designer.
        throw new InvalidInput(
          "",
          "You're already driving, so nothing was saved. Use Change seats on your car.",
        );
      }
      return null;
    }
    // A member who lost a seat and now drives no longer needs telling.
    await tx
      .delete(eventCarRiders)
      .where(
        and(
          eq(eventCarRiders.eventId, input.eventId),
          eq(eventCarRiders.memberId, actor.memberId),
        ),
      );
    return { title, seats: made.seats };
  },
  audit: audit("Offered to drive to an event"),
});

export const changeSeats = defineAction({
  name: "carpools.change-seats",
  input: z.object({ eventId: z.uuid(), seats, ...trip }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const title = await signedUpFor(tx, actor, input.eventId);
    const car = await lockCar(tx, input.eventId, actor.memberId);
    if (!car) throw new NotFound("Your car");
    const riders = await ridersIn(tx, input.eventId, actor.memberId);
    if (input.seats < riders) {
      throw new InvalidInput(
        "seats",
        `You have ${riders} riders, so you need at least ${riders} seats.`,
      );
    }
    await tx
      .update(eventCars)
      .set({
        seats: input.seats,
        ...(input.leavingFrom !== undefined && {
          leavingFrom: input.leavingFrom || null,
        }),
        ...(input.leavingAt !== undefined && { leavingAt: input.leavingAt }),
      })
      .where(
        and(
          eq(eventCars.eventId, input.eventId),
          eq(eventCars.driverId, actor.memberId),
        ),
      );
    return { title };
  },
  audit: audit("Changed the seats in their car"),
});

export const takeSeat = defineAction({
  name: "carpools.take-seat",
  input: z.object({ eventId: z.uuid(), driverId: z.uuid() }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const title = await signedUpFor(tx, actor, input.eventId);
    const car = await lockCar(tx, input.eventId, input.driverId);
    if (!car) throw new InvalidInput("", SEAT_TAKEN);
    const mine = await seatOf(tx, input.eventId, actor.memberId);
    // Taking the same seat again is safe: a retry finds it done.
    if (mine === input.driverId) return null;
    if (mine || (await lockCar(tx, input.eventId, actor.memberId))) {
      // Placeholder copy, not yet worded by the designer.
      throw new InvalidInput("", "You're already in a car.");
    }
    if ((await ridersIn(tx, input.eventId, input.driverId)) >= car.seats) {
      throw new InvalidInput("", SEAT_TAKEN);
    }
    const seat = { driverId: input.driverId, droppedById: null };
    await tx
      .insert(eventCarRiders)
      .values({ eventId: input.eventId, memberId: actor.memberId, ...seat })
      .onConflictDoUpdate({
        target: [eventCarRiders.eventId, eventCarRiders.memberId],
        set: seat,
      });
    return { title };
  },
  audit: audit("Took a seat in a carpool"),
});

export const leaveCar = defineAction({
  name: "carpools.leave-car",
  input: z.object({ eventId: z.uuid() }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const title = await signedUpFor(tx, actor, input.eventId);
    const left = await tx
      .delete(eventCarRiders)
      .where(
        and(
          eq(eventCarRiders.eventId, input.eventId),
          eq(eventCarRiders.memberId, actor.memberId),
        ),
      )
      .returning({ driverId: eventCarRiders.driverId });
    return left[0]?.driverId ? { title } : null;
  },
  audit: audit("Left a carpool"),
});

export const stopDriving = defineAction({
  name: "carpools.stop-driving",
  input: z.object({ eventId: z.uuid() }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const title = await signedUpFor(tx, actor, input.eventId);
    const stopped = await removeCar(tx, input.eventId, actor.memberId, title);
    return stopped ? { title } : null;
  },
  audit: audit("Stopped driving to an event"),
});

/**
 * Takes the driver's car away: each rider is told and keeps a row saying who
 * stopped, until they take another seat. False when they weren't driving.
 * Also used when a driver cancels their sign-up.
 */
export async function removeCar(
  tx: Database,
  eventId: string,
  driverId: string,
  title: string,
): Promise<boolean> {
  const car = await lockCar(tx, eventId, driverId);
  if (!car) return false;
  const riders = await tx
    .update(eventCarRiders)
    .set({ driverId: null, droppedById: driverId })
    .where(
      and(
        eq(eventCarRiders.eventId, eventId),
        eq(eventCarRiders.driverId, driverId),
      ),
    )
    .returning({ memberId: eventCarRiders.memberId });
  await tx
    .delete(eventCars)
    .where(
      and(eq(eventCars.eventId, eventId), eq(eventCars.driverId, driverId)),
    );
  const driver = await stoppedDriverName(tx, driverId);
  for (const { memberId } of riders) {
    await sendNotification(tx, {
      // Each car is a new offer, so stopping again tells its riders again. The
      // driver's id is how their name is taken out if their account is deleted.
      key: `driver-stopped:${eventId}:${driverId}:${car.createdAt.getTime()}:${memberId}`,
      memberId,
      category: "events",
      kind: "driver-stopped",
      icon: "car",
      // Placeholder copy, not yet worded by the designer.
      text: [
        { text: driver, bold: true },
        { text: " stopped driving to " },
        { text: title, bold: true },
        { text: ", so you don't have a seat." },
      ],
      href: `/events/${eventId}/carpools`,
      // Placeholder copy, not yet worded by the designer.
      email: { subject: `You don't have a seat to ${title}` },
    });
  }
  return true;
}
