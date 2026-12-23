// Helpers for the calendar sharing specs: calendars and events put in the end
// to end database as if Google already had them, so no test depends on HQ's
// own Google connection. Not a test file.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { NOT_OPENING } from "../../server/calendars.ts";
import { getDb } from "../../server/db/index.ts";
import {
  calendarAudiences,
  calendarEditors,
  calendars,
  googleEventCopies,
  outbox,
} from "../../server/db/schema.ts";
import { execMemberId, makeAudienceEvent } from "./events-helpers";

const googleIdFor = (tag: string) => `share-${tag}@group.calendar.google.com`;

/** A chapter calendar already in Google. With `only`, it's private to those members. */
export async function seedCalendar({ only }: { only?: string[] } = {}) {
  const tag = randomUUID().slice(0, 8);
  const name = `Delta ${tag}`;
  const db = getDb();
  const [calendar] = await db
    .insert(calendars)
    .values({ name, color: "purple", googleCalendarId: googleIdFor(tag) })
    .returning({ id: calendars.id });
  const id = calendar!.id;
  await db
    .insert(calendarEditors)
    .values({ calendarId: id, memberId: await execMemberId() });
  for (const memberId of only ?? [])
    await db.insert(calendarAudiences).values({ calendarId: id, memberId });
  return { id, name, tag, googleId: googleIdFor(tag) };
}

/**
 * An event with a copy in Google: on the chapter calendar given, or else on
 * a requirement's calendar of its own.
 */
export async function seedEvent(calendar?: { id: string; googleId: string }) {
  const tag = randomUUID().slice(0, 8);
  const title = `Cleanup ${tag}`;
  const eventId = await makeAudienceEvent({
    title,
    ...(calendar ? { calendarId: calendar.id } : {}),
  });
  const db = getDb();
  let on = calendar;
  if (!on) {
    const { rows } = await db.$client.query(
      `select c.id from calendars c
       join event_credits ec on ec.requirement_id = c.requirement_id
       where ec.event_id = $1 and ec.kind = 'attending' and ec.position = 0`,
      [eventId],
    );
    const id = (rows[0] as { id: string }).id;
    // Already open in Google: a requirement's calendar starts out waiting to be
    // made public, and gives out no address until HQ has opened it.
    await db
      .update(calendars)
      .set({ googleCalendarId: googleIdFor(tag), ...NOT_OPENING })
      .where(eq(calendars.id, id));
    on = { id, googleId: googleIdFor(tag) };
  }
  await db
    .insert(googleEventCopies)
    .values({ eventId, googleCalendarId: on.googleId })
    .onConflictDoUpdate({
      target: googleEventCopies.eventId,
      set: { googleCalendarId: on.googleId },
    });
  return { id: eventId, title, calendarId: on.id };
}

/** A requirement's calendar already in Google. */
export async function seedRequirementCalendar() {
  const event = await seedEvent();
  const [calendar] = await getDb()
    .select()
    .from(calendars)
    .where(eq(calendars.id, event.calendarId));
  return {
    id: calendar!.id,
    name: calendar!.name,
    /** The part of its Google id that its addresses carry. */
    tag: calendar!.googleCalendarId!.split("@")[0]!,
  };
}

/** How many requests of this kind were queued for the address. */
export async function queuedFor(
  kind: "calendar-share" | "calendar-unshare",
  email: string,
) {
  const rows = await getDb()
    .select({ id: outbox.id })
    .from(outbox)
    .where(
      sql`${outbox.kind} = ${kind} and ${outbox.payload}::text like ${`%${email}%`}`,
    );
  return rows.length;
}

/** Takes a chapter calendar away again, so other tests' lists stay as they were. */
export async function removeCalendar(id: string) {
  const db = getDb();
  await db.delete(outbox).where(sql`${outbox.payload}->>'calendarId' = ${id}`);
  await db.delete(calendars).where(eq(calendars.id, id));
}
