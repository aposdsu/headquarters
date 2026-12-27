import { TZDate } from "@date-fns/tz";
import { and, eq } from "drizzle-orm";
import { appName, getChapterSettings } from "./chapter-settings.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { events } from "./db/schema.ts";
import { notSuggested } from "./events.ts";
import { googleEventId } from "./google/calendar-sync.ts";
import { eventLink } from "./google/member-copies.ts";

// "Add to calendar", for members who haven't connected Google Calendar: they
// save the event themselves, from a one-event iCalendar file or from Google's
// own new-event page. HQ calls nothing and can't change the copy afterwards.

const description = (eventId: string, app: string) =>
  `Deleting this doesn't cancel your sign-up. Cancel it in ${app}: ${eventLink(eventId)}`;

async function load(db: Database, eventId: string) {
  const [event] = await db
    .select()
    .from(events)
    .where(and(eq(events.id, eventId), notSuggested));
  if (!event) return null;
  const settings = await getChapterSettings(db);
  return { event, timeZone: settings.timeZone, app: appName(settings) };
}

/** 20270302T220000Z, the UTC form both formats take. */
const utc = (d: Date) =>
  d
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

/** An all-day event's date in the chapter's time zone, as 20270305. */
function localDay(d: Date, timeZone: string) {
  const t = new TZDate(d, timeZone);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}`;
}

/** iCalendar text: backslashes, semicolons, commas and line breaks escaped. */
const text = (value: string) =>
  value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");

/** Lines longer than 75 octets continue on the next, after a space. */
function fold(line: string): string {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let rest = line;
  let limit = 75;
  while (Buffer.byteLength(rest, "utf8") > limit) {
    let cut = limit;
    while (Buffer.byteLength(rest.slice(0, cut), "utf8") > limit) cut--;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
    limit = 74; // the leading space counts
  }
  parts.push(rest);
  return parts.join("\r\n ");
}

/**
 * The event as a one-event iCalendar file. Its UID is the chapter's Google
 * event's, so a calendar app that also shows the public calendar sees one
 * event, not two. No organiser or guests: it's the member's own copy.
 */
export async function eventIcs(
  db: Database,
  eventId: string,
): Promise<{ filename: string; text: string } | null> {
  const found = await load(db, eventId);
  if (!found) return null;
  const { event, timeZone, app } = found;
  const when = event.allDay
    ? [
        `DTSTART;VALUE=DATE:${localDay(event.startsAt, timeZone)}`,
        `DTEND;VALUE=DATE:${localDay(event.endsAt, timeZone)}`,
      ]
    : [`DTSTART:${utc(event.startsAt)}`, `DTEND:${utc(event.endsAt)}`];
  const place = event.locations.map((l) => l.text).join(", ");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//HQ//Events//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${googleEventId(event.id)}@google.com`,
    `DTSTAMP:${utc(now())}`,
    ...when,
    `SUMMARY:${text(event.title)}`,
    ...(place ? [`LOCATION:${text(place)}`] : []),
    `DESCRIPTION:${text(description(event.id, app))}`,
    `URL:${eventLink(event.id)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  const name =
    event.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "event";
  return {
    filename: `${name}.ics`,
    text: lines.map(fold).join("\r\n") + "\r\n",
  };
}

/** Google Calendar's new-event page with the event filled in, for the member to save. */
export async function googleTemplateUrl(
  db: Database,
  eventId: string,
): Promise<string | null> {
  const found = await load(db, eventId);
  if (!found) return null;
  const { event, timeZone, app } = found;
  const dates = event.allDay
    ? `${localDay(event.startsAt, timeZone)}/${localDay(event.endsAt, timeZone)}`
    : `${utc(event.startsAt)}/${utc(event.endsAt)}`;
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: event.title,
    dates,
    details: description(event.id, app),
  });
  const place = event.locations.map((l) => l.text).join(", ");
  if (place) params.set("location", place);
  return `https://calendar.google.com/calendar/render?${params}`;
}
