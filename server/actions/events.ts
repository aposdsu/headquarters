import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { parseDuration } from "../../lib/duration.ts";
import { sanitizeRichText } from "../../lib/rich-text.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  eventAttendance,
  eventChairs,
  eventCredits,
  events,
  eventSignUps,
  members,
  requirements,
} from "../db/schema.ts";
import {
  canEditEvent,
  fromWallClock,
  getEvent,
  hasRoomToVolunteer,
  isFull,
  signUpWindow,
  type CreditKind,
  type EventDetail,
} from "../events.ts";
import { loadAccess } from "../permissions/check.ts";
import {
  defineAction,
  Forbidden,
  InvalidInput,
  NotFound,
  type Actor,
} from "./define.ts";

// Creating and changing events. Times come in as wall-clock times in the
// chapter's time zone ("2027-03-02T14:00"); credit as typed in the form
// ("1h 30m", "0", "2"), read in the requirement's unit.

const FEATURE = "events";
const WALL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

const LISTS = {
  attendCredit: "attending",
  runCredit: "running",
  driverCredit: "driving",
} as const satisfies Record<string, CreditKind>;
type List = keyof typeof LISTS;

const creditRow = z.object({
  requirementId: z.string().trim().max(40),
  credit: z.string().trim().max(20),
});
const creditList = z.array(creditRow).max(20).default([]);
const wallClock = z.string().regex(WALL);

const eventFields = z.object({
  title: z.string().trim().min(1, "Add a title.").max(200),
  starts: wallClock,
  ends: wallClock,
  allDay: z.boolean().default(false),
  repeat: z.literal("none").default("none"),
  locations: z
    .array(
      z.object({
        text: z.string().trim().min(1).max(500),
        note: z.string().trim().max(200).optional(),
      }),
    )
    .max(10)
    .default([]),
  description: z.string().max(200_000).default(""),
  attendCredit: creditList,
  runCredit: creditList,
  driverCredit: creditList,
  organiserId: z.uuid().optional(),
  chairIds: z.array(z.uuid()).max(50).default([]),
  volunteerChairs: z.int().min(1).max(50).nullable().default(null),
  attendanceLimit: z.int().min(1).max(100_000).nullable().default(null),
  signUpsOpen: wallClock.nullable().default(null),
  signUpsLock: wallClock.nullable().default(null),
});
type Fields = z.output<typeof eventFields>;

/** The form's own checks, each under the field it's about ("attendCredit.0.credit"). */
function checkFields(v: Fields, ctx: z.RefinementCtx) {
  const problem = (path: string, message: string) =>
    ctx.addIssue({ code: "custom", path: [path], message });
  if (v.allDay) {
    if (v.ends.slice(0, 10) < v.starts.slice(0, 10)) {
      problem("ends", "Choose an end date on or after the start date.");
    }
  } else if (v.ends <= v.starts) {
    problem("ends", "Enter an end time after the start time.");
  }
  if (!v.attendCredit.length) {
    problem("attendCredit", "Add a main requirement.");
  }
  for (const list of Object.keys(LISTS) as List[]) {
    v[list].forEach((row, i) => {
      if (!z.uuid().safeParse(row.requirementId).success) {
        problem(`${list}.${i}.requirementId`, "Choose a requirement.");
      }
      if (!row.credit)
        problem(`${list}.${i}.credit`, "Enter the credit, or 0.");
    });
  }
}

/**
 * Checks what the fields point at and writes everything but the event row:
 * its credit and chairs. Credit is read in each requirement's unit: minutes
 * for hours, a whole number otherwise.
 */
async function saveParts(
  tx: Database,
  eventId: string,
  input: Fields,
  organiserId: string,
) {
  const requirementIds = (Object.keys(LISTS) as List[]).flatMap((list) =>
    input[list].map((r) => r.requirementId),
  );
  const kinds = new Map(
    (
      await tx
        .select({ id: requirements.id, kind: requirements.kind })
        .from(requirements)
        .where(inArray(requirements.id, requirementIds))
    ).map((r) => [r.id, r.kind]),
  );
  const credits: (typeof eventCredits.$inferInsert)[] = [];
  for (const list of Object.keys(LISTS) as List[]) {
    input[list].forEach((row, position) => {
      const kind = kinds.get(row.requirementId);
      if (!kind) {
        throw new InvalidInput(
          `${list}.${position}.requirementId`,
          "Choose a requirement.",
        );
      }
      const amount =
        kind === "hours"
          ? parseDuration(row.credit)
          : /^\d{1,6}$/.test(row.credit)
            ? Number(row.credit)
            : null;
      if (amount === null) {
        throw new InvalidInput(
          `${list}.${position}.credit`,
          "Enter the credit, or 0.",
        );
      }
      credits.push({
        eventId,
        kind: LISTS[list],
        position,
        requirementId: row.requirementId,
        amount,
      });
    });
  }

  const people = [...new Set([organiserId, ...input.chairIds])];
  const found = await tx
    .select({ id: members.id })
    .from(members)
    .where(inArray(members.id, people));
  if (found.length !== people.length) throw new NotFound("That member");

  // Chairs who volunteered stay marked as volunteers while they're kept.
  const volunteered = new Set(
    (
      await tx
        .select({ memberId: eventChairs.memberId })
        .from(eventChairs)
        .where(
          and(
            eq(eventChairs.eventId, eventId),
            eq(eventChairs.volunteered, true),
          ),
        )
    ).map((c) => c.memberId),
  );
  await tx.delete(eventCredits).where(eq(eventCredits.eventId, eventId));
  await tx.delete(eventChairs).where(eq(eventChairs.eventId, eventId));
  await tx.insert(eventCredits).values(credits);
  const chairs = [...new Set(input.chairIds)];
  if (chairs.length) {
    await tx.insert(eventChairs).values(
      chairs.map((memberId) => ({
        eventId,
        memberId,
        volunteered: volunteered.has(memberId),
      })),
    );
  }
}

/** The event row's columns from the form's fields. */
async function columns(tx: Database, input: Fields, organiserId: string) {
  const { timeZone } = await getChapterSettings(tx);
  const at = (wall: string | null) =>
    wall === null ? null : fromWallClock(wall, timeZone);
  // An all-day event runs from midnight on its first date to midnight after
  // its last.
  const startsAt = input.allDay
    ? at(`${input.starts.slice(0, 10)}T00:00`)!
    : at(input.starts)!;
  const endsAt = input.allDay
    ? new Date(
        fromWallClock(`${input.ends.slice(0, 10)}T00:00`, timeZone).getTime() +
          24 * 60 * 60 * 1000,
      )
    : at(input.ends)!;
  return {
    title: input.title,
    startsAt,
    endsAt,
    allDay: input.allDay,
    locations: input.locations.map((l) => ({
      text: l.text,
      note: l.note || null,
    })),
    description: sanitizeRichText(input.description),
    organiserMemberId: organiserId,
    volunteerChairs: input.volunteerChairs,
    attendanceLimit: input.attendanceLimit,
    signUpsOpenAt: at(input.signUpsOpen),
    signUpsLockAt: at(input.signUpsLock),
    updatedAt: now(),
  };
}

export const createEvent = defineAction({
  name: "events.create",
  // The id is the form's idempotency key, so a double submit makes one event.
  input: eventFields
    .extend({ id: z.uuid().optional() })
    .superRefine(checkFields),
  permission: "create-events",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const id = input.id ?? randomUUID();
    const [existing] = await tx
      .select({ id: events.id })
      .from(events)
      .where(eq(events.id, id));
    if (existing) return { id, title: input.title, created: false };
    const organiserId = input.organiserId ?? actor.memberId;
    await tx.insert(events).values({
      id,
      ...(await columns(tx, input, organiserId)),
      createdByMemberId: actor.memberId,
    });
    await saveParts(tx, id, input, organiserId);
    return { id, title: input.title, created: true };
  },
  audit: (_input, event) =>
    event.created
      ? {
          summary: "Created an event",
          recordType: "event",
          recordId: event.id,
          recordName: event.title,
        }
      : null,
});

/** Loads the event for a change, refusing anyone who may not edit it. */
async function forEditing(tx: Database, actor: Actor, id: string) {
  await tx
    .select({ id: events.id })
    .from(events)
    .where(eq(events.id, id))
    .for("update");
  const event = await getEvent(tx, id);
  if (!event) throw new NotFound("That event");
  if (!canEditEvent(await loadAccess(tx, actor.memberId), event)) {
    throw new Forbidden();
  }
  return event;
}

export const updateEvent = defineAction({
  name: "events.update",
  input: eventFields.extend({ id: z.uuid() }).superRefine(checkFields),
  // The organiser, the event's chairs and anyone who can create events; checked
  // against the event in `run`.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const event = await forEditing(tx, actor, input.id);
    const organiserId =
      input.organiserId ?? event.organiserId ?? actor.memberId;
    await tx
      .update(events)
      .set(await columns(tx, input, organiserId))
      .where(eq(events.id, input.id));
    await saveParts(tx, input.id, input, organiserId);
    return { id: input.id, title: input.title };
  },
  audit: (_input, event) => ({
    summary: "Changed an event",
    recordType: "event",
    recordId: event.id,
    recordName: event.title,
  }),
});

export const volunteerToChair = defineAction({
  name: "events.volunteer-to-chair",
  input: z.object({ id: z.uuid() }),
  // Anyone who can sign up, which until audiences exist is every member.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    // One volunteer at a time per event, so two can't take the last place.
    await tx
      .select({ id: events.id })
      .from(events)
      .where(eq(events.id, input.id))
      .for("update");
    const event = await getEvent(tx, input.id);
    if (!event) throw new NotFound("That event");
    if (event.chairIds.includes(actor.memberId)) {
      return { id: event.id, title: event.title, added: false };
    }
    if (!hasRoomToVolunteer(event)) {
      // Placeholder copy, not yet worded by the designer.
      throw new InvalidInput("", "There's no room for another chair.");
    }
    await tx
      .insert(eventSignUps)
      .values({ eventId: event.id, memberId: actor.memberId })
      .onConflictDoUpdate({
        target: [eventSignUps.eventId, eventSignUps.memberId],
        set: { cancelledAt: null },
      });
    await tx.insert(eventChairs).values({
      eventId: event.id,
      memberId: actor.memberId,
      volunteered: true,
    });
    return { id: event.id, title: event.title, added: true };
  },
  audit: (_input, event) =>
    event.added
      ? {
          summary: "Volunteered to chair an event",
          recordType: "event",
          recordId: event.id,
          recordName: event.title,
        }
      : null,
});

// Signing up and cancelling. Anyone who can sign up may, which until
// audiences exist is every member. Each locks the event's row first, so the
// open and lock times are read once for the whole change.

/** The event, locked, refusing a change once sign-ups aren't open. */
async function openForSignUps(tx: Database, id: string): Promise<EventDetail> {
  await tx
    .select({ id: events.id })
    .from(events)
    .where(eq(events.id, id))
    .for("update");
  const event = await getEvent(tx, id);
  if (!event) throw new NotFound("That event");
  const window = signUpWindow(event, now());
  if (window.state === "locked") {
    throw new InvalidInput("", "Sign-ups are locked.");
  }
  if (window.state === "not-open") {
    const { timeZone } = await getChapterSettings(tx);
    // Placeholder copy, not yet worded by the designer.
    throw new InvalidInput(
      "",
      `Sign-ups open ${formatChapterTime(window.opensAt, timeZone, "EEE, MMM d 'at' h:mm a")}.`,
    );
  }
  return event;
}

const noteFields = {
  note: z
    .string()
    .trim()
    .max(200, "Keep the note to 200 characters.")
    .optional(),
  noteForEveryone: z.boolean().optional(),
};

export const signUpForEvent = defineAction({
  name: "events.sign-up",
  input: z.object({ id: z.uuid(), ...noteFields }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const event = await openForSignUps(tx, input.id);
    // Signing up again is safe: a retry finds it done and changes nothing.
    if (event.signedUpIds.includes(actor.memberId)) {
      return { id: event.id, title: event.title, added: false };
    }
    // The event's row is locked and the count read under it, so two members
    // after the last spot can't both take it.
    if (isFull(event)) {
      // Placeholder copy, not yet worded by the designer.
      throw new InvalidInput("", "This event is full.");
    }
    const values = {
      note: input.note || null,
      noteForEveryone: input.noteForEveryone ?? false,
      cancelledAt: null,
    };
    await tx
      .insert(eventSignUps)
      .values({ eventId: event.id, memberId: actor.memberId, ...values })
      .onConflictDoUpdate({
        target: [eventSignUps.eventId, eventSignUps.memberId],
        set: values,
      });
    return { id: event.id, title: event.title, added: true };
  },
  audit: (_input, event) =>
    event.added
      ? {
          summary: "Signed up for an event",
          recordType: "event",
          recordId: event.id,
          recordName: event.title,
        }
      : null,
});

export const cancelEventSignUp = defineAction({
  name: "events.cancel-sign-up",
  input: z.object({ id: z.uuid() }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const event = await openForSignUps(tx, input.id);
    if (!event.signedUpIds.includes(actor.memberId)) {
      return { id: event.id, title: event.title, cancelled: false };
    }
    await tx
      .update(eventSignUps)
      .set({ cancelledAt: now() })
      .where(
        and(
          eq(eventSignUps.eventId, event.id),
          eq(eventSignUps.memberId, actor.memberId),
        ),
      );
    return { id: event.id, title: event.title, cancelled: true };
  },
  audit: (_input, event) =>
    event.cancelled
      ? {
          summary: "Cancelled a sign-up",
          recordType: "event",
          recordId: event.id,
          recordName: event.title,
        }
      : null,
});

const clockTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time.");

// A summary, or the times arrived and left, never both.
const attendanceFields = z
  .object({
    id: z.uuid(),
    summary: z
      .string()
      .trim()
      // Placeholder copy, not yet worded by the designer.
      .min(1, "Say what you did.")
      .max(500, "Keep it to 500 characters.")
      .optional(),
    arrived: clockTime.optional(),
    left: clockTime.optional(),
  })
  .superRefine((v, ctx) => {
    const times = v.arrived !== undefined || v.left !== undefined;
    const complete =
      v.summary !== undefined
        ? !times
        : v.arrived !== undefined && v.left !== undefined;
    if (!complete) {
      // Placeholder copy, not yet worded by the designer.
      ctx.addIssue({
        code: "custom",
        message: "Send a summary, or the times you arrived and left.",
      });
    }
  });

/**
 * A member on an event's list says what they did, from the moment it ends
 * until it's closed. Sending again replaces what they sent. It waits for the
 * closer and gives no credit.
 */
export const submitAttendance = defineAction({
  name: "events.submit-attendance",
  input: attendanceFields,
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    // Locked, so an event can't close between the check and the save.
    await tx
      .select({ id: events.id })
      .from(events)
      .where(eq(events.id, input.id))
      .for("update");
    const event = await getEvent(tx, input.id);
    if (!event) throw new NotFound("That event");
    // Its own key, so the form knows to stop offering to send.
    if (event.closedAt) {
      throw new InvalidInput(
        "closed",
        "This event was closed, so attendance can't be sent. Ask the organiser.",
      );
    }
    if (!event.signedUpIds.includes(actor.memberId)) throw new Forbidden();
    if (now() < event.ends) {
      // Placeholder copy, not yet worded by the designer.
      throw new InvalidInput("", "Send attendance once the event has ended.");
    }
    // Earlier on the clock is only right on an event that runs past midnight.
    const { arrived, left } = input;
    if (arrived !== undefined && left !== undefined && left <= arrived) {
      const { timeZone } = await getChapterSettings(tx);
      const day = (at: Date) => formatChapterTime(at, timeZone, "yyyy-MM-dd");
      // An event ending at midnight ends on the day before, though someone
      // may have left right at midnight.
      const oneDay =
        day(event.starts) === day(new Date(event.ends.getTime() - 1));
      const atMidnight = left === "00:00" && arrived !== "00:00";
      if (oneDay && !atMidnight) {
        throw new InvalidInput(
          "left",
          "Enter a time you left after the time you arrived.",
        );
      }
    }
    const values = {
      summary: input.summary ?? null,
      arrived: input.arrived ?? null,
      left: input.left ?? null,
      updatedAt: now(),
    };
    await tx
      .insert(eventAttendance)
      .values({ eventId: event.id, memberId: actor.memberId, ...values })
      .onConflictDoUpdate({
        target: [eventAttendance.eventId, eventAttendance.memberId],
        set: values,
      });
    return { id: event.id, title: event.title };
  },
  audit: (_input, event) => ({
    summary: "Sent attendance for an event",
    recordType: "event",
    recordId: event.id,
    recordName: event.title,
  }),
});

/** Changes the member's own note on an event they're signed up for; empty removes it. */
export const saveSignUpNote = defineAction({
  name: "events.save-sign-up-note",
  input: z.object({
    id: z.uuid(),
    note: noteFields.note,
    noteForEveryone: z.boolean(),
  }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    // A note changes with the sign-up, so not once sign-ups lock.
    const event = await openForSignUps(tx, input.id);
    const saved = await tx
      .update(eventSignUps)
      .set({ note: input.note || null, noteForEveryone: input.noteForEveryone })
      .where(
        and(
          eq(eventSignUps.eventId, event.id),
          eq(eventSignUps.memberId, actor.memberId),
          isNull(eventSignUps.cancelledAt),
        ),
      )
      .returning({ memberId: eventSignUps.memberId });
    // Placeholder copy, not yet worded by the designer.
    if (!saved.length)
      throw new InvalidInput("", "Sign up first, then add a note.");
    return event;
  },
  audit: (_input, event) => ({
    summary: "Changed a sign-up note",
    recordType: "event",
    recordId: event.id,
    recordName: event.title,
  }),
});
