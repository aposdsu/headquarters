import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  nextRequirementColor,
  REQUIREMENT_COLORS,
} from "../../lib/requirement-colors.ts";
import {
  googleCalendarsOn,
  eventsToMove,
  googleDeleteNeeded,
  otherCalendarColors,
  queueCalendarCreate,
  queueCalendarDelete,
} from "../calendars.ts";
import type { Database } from "../db/index.ts";
import { calendars, events } from "../db/schema.ts";
import { listRequirements } from "../requirements.ts";
import { defineAction, defineRead, InvalidInput, NotFound } from "./define.ts";

// Chapter calendars that aren't a requirement's, such as a meetings
// calendar. A requirement's own calendar comes and goes with the requirement
// (server/actions/requirements.ts).

const PERMISSION = "manage-calendars";
const FEATURE = "google-calendars";

const NAME_ERROR = "Give the calendar a name.";
const LENGTH_ERROR = "Keep the name to 40 characters or fewer.";

type Saved = { id: string; name: string };

const audit = (summary: string) => (_input: unknown, r: Saved) => ({
  summary,
  recordType: "calendar",
  recordId: r.id,
  recordName: r.name,
});

/** Refuses a name another calendar has, a requirement's included. */
async function checkNameFree(tx: Database, name: string) {
  const [taken] = await tx
    .select({ id: calendars.id })
    .from(calendars)
    .where(sql`lower(${calendars.name}) = lower(${name})`);
  if (taken) {
    throw new InvalidInput(
      "name",
      `There's already a calendar called ${name}.`,
    );
  }
}

/**
 * Makes a calendar that isn't a requirement's, and a public Google calendar
 * for it. Without a color it takes the first one no requirement or calendar
 * uses.
 */
export const createCalendar = defineAction({
  name: "calendars.create",
  input: z.object({
    id: z.uuid().optional(),
    name: z.string().trim().min(1, NAME_ERROR).max(40, LENGTH_ERROR),
    color: z.enum(REQUIREMENT_COLORS).optional(),
  }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }): Promise<Saved> => {
    if (input.id) {
      const [made] = await tx
        .select({ id: calendars.id, name: calendars.name })
        .from(calendars)
        .where(eq(calendars.id, input.id));
      if (made) return made;
    }
    await checkNameFree(tx, input.name);
    const color =
      input.color ??
      nextRequirementColor([
        ...(await listRequirements(tx)).map((r) => r.color),
        ...(await otherCalendarColors(tx)),
      ]);
    const [saved] = await tx
      .insert(calendars)
      .values({
        ...(input.id ? { id: input.id } : {}),
        name: input.name,
        color,
      })
      .returning({ id: calendars.id, name: calendars.name });
    if (await googleCalendarsOn(tx)) await queueCalendarCreate(tx, saved!.id);
    return saved!;
  },
  audit: audit("Created a calendar"),
});

/** A calendar that isn't a requirement's, locked for a change. */
async function ownCalendar(tx: Database, id: string, lock = false) {
  const query = tx
    .select()
    .from(calendars)
    .where(and(eq(calendars.id, id), isNull(calendars.requirementId)));
  const [calendar] = lock ? await query.for("update") : await query;
  if (!calendar) throw new NotFound("That calendar");
  return calendar;
}

/** The events on a calendar, soonest first. */
async function eventsOn(db: Database, calendarId: string) {
  return db
    .select({ id: events.id, title: events.title, startsAt: events.startsAt })
    .from(events)
    .where(eq(events.calendarId, calendarId))
    .orderBy(asc(events.startsAt));
}

/**
 * What deleting a calendar changes, for its confirmation: the events on it,
 * which move back to their main requirement's calendar.
 */
export const describeCalendarDelete = defineRead({
  input: z.object({ id: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ db, input }) => {
    const calendar = await ownCalendar(db, input.id);
    const on = await eventsOn(db, calendar.id);
    return { name: calendar.name, eventCount: on.length, events: on };
  },
});

/**
 * Deletes a calendar that isn't a requirement's. Its events move back to
 * their main requirement's calendar, in HQ and in Google, and then the
 * Google calendar is deleted.
 */
export const deleteCalendar = defineAction({
  name: "calendars.delete",
  input: z.object({ id: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }): Promise<Saved> => {
    const calendar = await ownCalendar(tx, input.id, true);
    if (await googleDeleteNeeded(tx, calendar)) {
      await queueCalendarDelete(
        tx,
        calendar,
        await eventsToMove(tx, calendar.id),
      );
    }
    // Its events' calendar becomes empty: their main requirement's.
    await tx.delete(calendars).where(eq(calendars.id, calendar.id));
    return { id: calendar.id, name: calendar.name };
  },
  audit: audit("Deleted a calendar"),
});
