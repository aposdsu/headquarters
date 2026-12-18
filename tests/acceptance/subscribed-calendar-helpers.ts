// Helpers for the subscribed calendar screens: a calendar and HQ's copy of its
// events seeded straight into the database, seen only by one member, and the
// background reads queued for it. Not a test file.
import { randomUUID } from "node:crypto";
import { TZDate } from "@date-fns/tz";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  calendarAudiences,
  calendars,
  members,
  outbox,
  subscribedCalendarEvents,
} from "../../server/db/schema.ts";
import { today } from "./calendar-helpers";

export const READ_KIND = "subscribed-calendar-read";
export const HOUR = 3_600_000;

export async function memberIdOf(email: string): Promise<string> {
  const [row] = await getDb()
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, email));
  return row!.id;
}

/** A subscribed calendar with one event at noon today, for `memberId` to see. */
export async function seedSubscribed(
  memberId: string,
  { readAt = new Date(), readFailedAt = null as Date | null } = {},
) {
  const tag = randomUUID().slice(0, 8);
  const name = `Gamma ${tag}`;
  const googleName = `Gamma Omicron ${tag}`;
  const title = `Rush mixer ${tag}`;
  // Noon to 1 pm today in the chapter's time zone: an event around "now"
  // spans two days near midnight and shows as two rows.
  const [year, month, day] = today().split("-").map(Number);
  const noon = new TZDate(year!, month! - 1, day!, 12, "America/Los_Angeles");
  const db = getDb();
  const [calendar] = await db
    .insert(calendars)
    .values({
      name,
      color: "purple",
      subscribedGoogleId: `${tag}@group.calendar.google.com`,
      googleName,
      syncToken: `sync-${tag}`,
      readAt,
      readFailedAt,
    })
    .returning({ id: calendars.id });
  await db
    .insert(calendarAudiences)
    .values({ calendarId: calendar!.id, memberId });
  await db.insert(subscribedCalendarEvents).values({
    calendarId: calendar!.id,
    googleEventId: `event-${tag}`,
    title,
    startsAt: new Date(noon.getTime()),
    endsAt: new Date(noon.getTime() + HOUR),
    location: "Storm Hall",
    description: "<p>Bring a friend.</p>",
    htmlLink: "https://www.google.com/calendar/event?eid=1",
  });
  return { id: calendar!.id, name, googleName, title };
}

/** The background reads queued for the calendar. */
export function queuedReads(calendarId: string) {
  return getDb()
    .select({ id: outbox.id })
    .from(outbox)
    .where(
      and(
        eq(outbox.kind, READ_KIND),
        sql`${outbox.payload}->>'calendarId' = ${calendarId}`,
      ),
    );
}

/** The calendar's row and its copied events, as stored. */
export async function stored(calendarId: string) {
  const db = getDb();
  return {
    calendars: await db
      .select()
      .from(calendars)
      .where(eq(calendars.id, calendarId)),
    events: await db
      .select()
      .from(subscribedCalendarEvents)
      .where(eq(subscribedCalendarEvents.calendarId, calendarId)),
  };
}

export async function removeSubscribed(calendarId: string) {
  const db = getDb();
  await db
    .delete(outbox)
    .where(sql`${outbox.payload}->>'calendarId' = ${calendarId}`);
  await db.delete(calendars).where(eq(calendars.id, calendarId));
}
