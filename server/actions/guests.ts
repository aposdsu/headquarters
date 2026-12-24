import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { queueGuestSync } from "../calendars.ts";
import type { Database } from "../db/index.ts";
import { eventGuests } from "../db/schema.ts";
import {
  canEditEvent,
  getEvent,
  GUEST_ANSWERS,
  isFull,
  runsEvent,
  type EventDetail,
  NOT_ON_CALENDAR,
} from "../events.ts";
import { loadAccess } from "../permissions/check.ts";
import { fillSpot, lockEvent } from "../waitlist.ts";
import {
  defineAction,
  Forbidden,
  InvalidInput,
  NotFound,
  type Actor,
} from "./define.ts";
import { eventRefusal } from "./event-refusal.ts";

// Guests: people on an event's sign-up list who aren't members. Whoever can
// edit the event adds them by name, with an email when Google should invite
// them, and changes their answer or takes them off. They take a spot but
// never earn credit. Google follows through the outbox.

const FEATURE = "guests";

// Placeholder copy, not yet worded by the designer.
const EVENT_FULL =
  "The event is full. Raise the attendance limit to add guests.";
const EVENT_CANCELLED = "This event was cancelled.";
const EMAIL_TAKEN = "That email is already on the list.";

/**
 * The event, locked for the change, refusing anyone who neither runs it (its
 * organiser and chairs) nor may edit it.
 */
async function editable(
  tx: Database,
  actor: Actor,
  eventId: string,
): Promise<EventDetail> {
  await lockEvent(tx, eventId);
  const event = await getEvent(tx, eventId);
  const access = await loadAccess(tx, actor.memberId);
  if (!event || !(runsEvent(access, event) || canEditEvent(access, event))) {
    throw eventRefusal(access, event);
  }
  if (event.suggestion) throw new InvalidInput("", NOT_ON_CALENDAR);
  return event;
}

const name = z
  .string()
  .trim()
  // Placeholder copy, not yet worded by the designer.
  .min(1, "Enter a name.")
  .max(200, "Keep the name to 200 characters.");

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "Not an email address.")
  .pipe(z.union([z.literal(""), z.email("Not an email address.")]))
  .optional()
  .nullable()
  .transform((value) => value || null);

export const addGuest = defineAction({
  name: "events.add-guest",
  input: z.object({
    eventId: z.uuid(),
    // Made by the form, so a double submit adds one guest.
    id: z.uuid().optional(),
    name,
    email,
  }),
  // Whoever may edit the event; checked against it in `run`.
  permission: "any-member",
  feature: FEATURE,
  once: (input) => input,
  run: async ({ tx, actor, input }) => {
    const event = await editable(tx, actor, input.eventId);
    const id = input.id ?? randomUUID();
    const [made] = await tx
      .select({ eventId: eventGuests.eventId })
      .from(eventGuests)
      .where(eq(eventGuests.id, id));
    if (made) {
      if (made.eventId !== event.id) throw new Forbidden();
      return { id, eventId: event.id, name: input.name, added: false };
    }
    if (event.cancelled) throw new InvalidInput("", EVENT_CANCELLED);
    if (isFull(event)) throw new InvalidInput("", EVENT_FULL);
    if (input.email) {
      const [same] = await tx
        .select({ id: eventGuests.id })
        .from(eventGuests)
        .where(
          and(
            eq(eventGuests.eventId, event.id),
            sql`lower(${eventGuests.email}) = ${input.email}`,
          ),
        );
      if (same) throw new InvalidInput("email", EMAIL_TAKEN);
    }
    await tx.insert(eventGuests).values({
      id,
      eventId: event.id,
      name: input.name,
      email: input.email,
      addedByMemberId: actor.memberId,
    });
    // Google invites them; a guest with no email is only on HQ's list.
    if (input.email) await queueGuestSync(tx, event.id);
    return { id, eventId: event.id, name: input.name, added: true };
  },
  audit: (_input, guest) =>
    guest.added
      ? {
          summary: "Added a guest to an event",
          recordType: "event_guest",
          recordId: guest.id,
          recordName: guest.name,
        }
      : null,
});

async function guestOf(tx: Database, guestId: string) {
  const [guest] = await tx
    .select()
    .from(eventGuests)
    .where(eq(eventGuests.id, guestId));
  if (!guest) throw new NotFound("That guest");
  return guest;
}

export const removeGuest = defineAction({
  name: "events.remove-guest",
  input: z.object({ guestId: z.uuid() }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const { eventId } = await guestOf(tx, input.guestId);
    await editable(tx, actor, eventId);
    const [guest] = await tx
      .delete(eventGuests)
      .where(eq(eventGuests.id, input.guestId))
      .returning();
    if (!guest) throw new NotFound("That guest");
    if (guest.email) await queueGuestSync(tx, eventId);
    // Their spot goes to the next member waiting, under the same lock.
    if (guest.answer !== "no") await fillSpot(tx, eventId);
    return { id: guest.id, eventId, name: guest.name };
  },
  audit: (_input, guest) => ({
    summary: "Removed a guest from an event",
    recordType: "event_guest",
    recordId: guest.id,
    recordName: guest.name,
  }),
});

export const setGuestAnswer = defineAction({
  name: "events.set-guest-answer",
  input: z.object({ guestId: z.uuid(), answer: z.enum(GUEST_ANSWERS) }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const { eventId } = await guestOf(tx, input.guestId);
    await editable(tx, actor, eventId);
    const [before] = await tx
      .select()
      .from(eventGuests)
      .where(eq(eventGuests.id, input.guestId));
    if (!before) throw new NotFound("That guest");
    const changed = before.answer !== input.answer;
    if (changed) {
      await tx
        .update(eventGuests)
        .set({ answer: input.answer })
        .where(eq(eventGuests.id, before.id));
      if (before.email) await queueGuestSync(tx, eventId, before.id);
      // A guest who now says No gives their spot to the next member waiting.
      if (input.answer === "no") await fillSpot(tx, eventId);
    }
    return { id: before.id, eventId, name: before.name, changed };
  },
  audit: (_input, guest) =>
    guest.changed
      ? {
          summary: "Changed a guest's answer",
          recordType: "event_guest",
          recordId: guest.id,
          recordName: guest.name,
        }
      : null,
});
