import { createHash } from "node:crypto";
import { TZDate } from "@date-fns/tz";
import {
  and,
  asc,
  eq,
  isNotNull,
  isNull,
  lte,
  notInArray,
  or,
} from "drizzle-orm";
import { z } from "zod";
import { now } from "../../clock.ts";
import type { Database } from "../../db/index.ts";
import {
  eventGuests,
  events,
  googleCalendarsMissing,
  googleCopyWrites,
  googleEventCopies,
} from "../../db/schema.ts";
import { Waiting } from "../../jobs/outbox.ts";
import {
  GoogleBadResponse,
  GoogleNeedsPermission,
  GoogleRequestFailed,
  GoogleUnavailable,
  refusedForGood,
  type GoogleDeps,
} from "../client.ts";
import {
  type Deps,
  calendarUrl,
  eventUrl,
  googleEventId,
  isGone,
  request,
} from "./google-api.ts";

// How long Google may still carry out a write whose answer never came.
const SENDING_MS = 10 * 60 * 1000;

const GoogleTime = z.object({
  dateTime: z.string().optional(),
  date: z.string().optional(),
});

export const GoogleEvent = z.object({
  id: z.string(),
  status: z.string().optional(),
  summary: z.string().optional(),
  description: z.string().optional(),
  location: z.string().optional(),
  start: GoogleTime.optional(),
  end: GoogleTime.optional(),
  guestsCanInviteOthers: z.boolean().optional(),
  guestsCanSeeOtherGuests: z.boolean().optional(),
});
export type GoogleEvent = z.infer<typeof GoogleEvent>;

export type EventRow = typeof events.$inferSelect;
type Body = ReturnType<typeof googleBody>;

/** Google's word for a guest's answer. */
const RESPONSE = {
  "needs-action": "needsAction",
  yes: "accepted",
  no: "declined",
  maybe: "tentative",
} as const;

/**
 * The event's guests who have an email, as Google's attendees. Google's
 * update replaces the whole event, so every write carries them or they're
 * dropped from the invitation.
 */
export async function attendeesOf(db: Database, eventId: string) {
  const guests = await db
    .select({
      id: eventGuests.id,
      email: eventGuests.email,
      name: eventGuests.name,
      answer: eventGuests.answer,
    })
    .from(eventGuests)
    .where(and(eq(eventGuests.eventId, eventId), isNotNull(eventGuests.email)))
    .orderBy(asc(eventGuests.addedAt), asc(eventGuests.id));
  return guests.map((g) => ({
    id: g.id,
    email: g.email!,
    displayName: g.name,
    responseStatus: RESPONSE[g.answer as keyof typeof RESPONSE],
  }));
}

export const Copy = GoogleEvent.partial({ id: true }).extend({
  /** Names this version of it: another one means something changed. */
  etag: z.string().optional(),
  attendees: z
    .array(
      z.object({ email: z.string(), responseStatus: z.string().optional() }),
    )
    .optional(),
});

/** Google's copy of the event, also a deleted one, or null when it never had one there. */
export async function readAnyCopy(
  db: Database,
  deps: GoogleDeps,
  googleCalendarId: string,
  googleId: string,
) {
  try {
    return await request(db, deps, eventUrl(googleCalendarId, googleId), Copy);
  } catch (error) {
    if (!isGone(error)) throw error;
    return null;
  }
}

/** Google's copy of the event, or null when it has none there. */
async function readCopy(...where: Parameters<typeof readAnyCopy>) {
  const copy = await readAnyCopy(...where);
  return copy?.status === "cancelled" ? null : copy;
}

export const answersIn = (copy: Awaited<ReturnType<typeof readCopy>>) =>
  new Map(
    (copy?.attendees ?? []).flatMap((a) =>
      a.responseStatus
        ? [[a.email.toLowerCase(), a.responseStatus] as const]
        : [],
    ),
  );

/** What each guest has answered in Google's copy of the event, by email. */
export async function answersOnGoogle(
  db: Database,
  deps: GoogleDeps,
  googleCalendarId: string,
  googleId: string,
) {
  // With no copy yet, every guest is new to Google.
  return answersIn(await readCopy(db, deps, googleCalendarId, googleId));
}

/** HQ's event as Google's copy should be. */
export function googleBody(event: EventRow, timeZone: string) {
  // An all-day event's dates are the chapter's; Google's end date is the day
  // after its last, as HQ's end is midnight after it.
  const day = (d: Date) => {
    const local = new TZDate(d, timeZone);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`;
  };
  return {
    id: googleEventId(event.id),
    status: "confirmed",
    summary: event.title,
    description: event.description,
    location: event.locations.map((l) => l.text).join(", "),
    start: event.allDay
      ? { date: day(event.startsAt) }
      : { dateTime: event.startsAt.toISOString(), timeZone },
    end: event.allDay
      ? { date: day(event.endsAt) }
      : { dateTime: event.endsAt.toISOString(), timeZone },
    // The guest list changes only through HQ or a guest's own answer.
    guestsCanInviteOthers: false,
    // Guests don't get each other's names and addresses.
    guestsCanSeeOtherGuests: false,
  };
}

function sameTime(
  copy: { dateTime?: string; date?: string } | undefined,
  want: Body["start"],
): boolean {
  if ("date" in want) return copy?.date === want.date;
  return (
    copy?.dateTime !== undefined &&
    new Date(copy.dateTime).getTime() === new Date(want.dateTime).getTime()
  );
}

const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("base64url");

const timeKey = (t: { dateTime?: string; date?: string } | undefined) =>
  t?.date ?? (t?.dateTime ? new Date(t.dateTime).getTime() : null);

/** An event's details in Google, without its guests or their answers. */
export const detailsHash = (copy: Omit<GoogleEvent, "id"> | Body) =>
  hash([
    copy.summary ?? "",
    copy.description ?? "",
    copy.location ?? "",
    timeKey(copy.start),
    timeKey(copy.end),
    copy.guestsCanInviteOthers === false,
  ]);

/** What a write tells the guests: the details, and who's invited. */
export const sentHash = (body: Body, guests: { email: string }[]) =>
  hash([detailsHash(body), guests.map((g) => g.email.toLowerCase()).sort()]);

/** What HQ last sent of the event, and what Google answered, if a write was confirmed. */
export async function lastWrite(db: Database, eventId: string) {
  const [row] = await db
    .select({
      sentHash: googleEventCopies.sentHash,
      returnedHash: googleEventCopies.returnedHash,
    })
    .from(googleEventCopies)
    .where(eq(googleEventCopies.eventId, eventId));
  return row;
}

/** Whether Google's copy says what HQ would send. */
export function matches(copy: GoogleEvent, want: Body): boolean {
  return (
    copy.status !== "cancelled" &&
    (copy.summary ?? "") === want.summary &&
    (copy.description ?? "") === want.description &&
    (copy.location ?? "") === want.location &&
    sameTime(copy.start, want.start) &&
    sameTime(copy.end, want.end) &&
    copy.guestsCanInviteOthers === false
  );
}

export async function copyOf(db: Database, eventId: string) {
  const [copy] = await db
    .select({ googleCalendarId: googleEventCopies.googleCalendarId })
    .from(googleEventCopies)
    .where(eq(googleEventCopies.eventId, eventId));
  return copy?.googleCalendarId ?? null;
}

export async function recordCopy(
  db: Database,
  eventId: string,
  googleCalendarId: string | null,
) {
  if (googleCalendarId === null) {
    await db
      .delete(googleEventCopies)
      .where(eq(googleEventCopies.eventId, eventId));
    return;
  }
  await db
    .insert(googleEventCopies)
    .values({ eventId, googleCalendarId })
    .onConflictDoUpdate({
      target: googleEventCopies.eventId,
      set: { googleCalendarId },
    });
}

/** Forgets every copy on a calendar that's gone from Google. */
export async function forgetCalendar(db: Database, googleCalendarId: string) {
  for (const table of [googleEventCopies, googleCopyWrites]) {
    await db.delete(table).where(eq(table.googleCalendarId, googleCalendarId));
  }
  await forgetMissing(db, googleCalendarId);
}

/** Google has the calendar after all, or it's settled that it doesn't. */
export const forgetMissing = (db: Database, googleCalendarId: string) =>
  db
    .delete(googleCalendarsMissing)
    .where(eq(googleCalendarsMissing.googleCalendarId, googleCalendarId));

const noteOf = (eventId: string, googleCalendarId: string) =>
  and(
    eq(googleCopyWrites.eventId, eventId),
    eq(googleCopyWrites.googleCalendarId, googleCalendarId),
  );

/** Remembers that a copy of the event may be on this calendar, so the next sync looks there. */
export async function noteCopy(
  db: Database,
  eventId: string,
  googleCalendarId: string,
  sendingUntil: Date | null = null,
) {
  const note = { eventId, googleCalendarId, sendingUntil };
  const save = db.insert(googleCopyWrites).values(note);
  if (!sendingUntil) return void (await save.onConflictDoNothing());
  await save.onConflictDoUpdate({
    target: [googleCopyWrites.eventId, googleCopyWrites.googleCalendarId],
    set: { sendingUntil },
  });
}

/** A write that's about to go out, and until when an earlier one there may still be on its way. */
type Sending = { until: Date; earlier: Date | null };

/** Forgets the event's notes that are settled, all but those on `except`. */
export const forgetNotes = (db: Database, eventId: string, except: string[]) =>
  db
    .delete(googleCopyWrites)
    .where(
      and(
        eq(googleCopyWrites.eventId, eventId),
        notSending(),
        notInArray(googleCopyWrites.googleCalendarId, except),
      ),
    );

/** Notes that a write is about to go to this calendar. */
export async function noteSending(
  db: Database,
  eventId: string,
  googleCalendarId: string,
): Promise<Sending> {
  const [before] = await db
    .select({ until: googleCopyWrites.sendingUntil })
    .from(googleCopyWrites)
    .where(noteOf(eventId, googleCalendarId));
  const until = new Date(now().getTime() + SENDING_MS);
  await noteCopy(db, eventId, googleCalendarId, until);
  return { until, earlier: before?.until ?? null };
}

/**
 * Notes that a write is over. An earlier one Google never answered may still
 * land, so its time stays, and a newer one's note is left to it.
 */
export async function noteEnded(
  db: Database,
  eventId: string,
  googleCalendarId: string,
  { until, earlier }: Sending,
  confirmed: boolean,
) {
  const own = and(
    noteOf(eventId, googleCalendarId),
    eq(googleCopyWrites.sendingUntil, until),
  );
  const stillGoing = earlier !== null && earlier > now();
  if (confirmed && !stillGoing) {
    await db.delete(googleCopyWrites).where(own);
  } else {
    await db
      .update(googleCopyWrites)
      .set({ sendingUntil: stillGoing ? earlier : null })
      .where(own);
  }
}

/** Unless Google never answered, nothing is still on its way. */
export const hasEnded = (error: unknown) =>
  error instanceof GoogleRequestFailed ||
  error instanceof GoogleUnavailable ||
  error instanceof GoogleBadResponse ||
  error instanceof Waiting;

export const notSending = () =>
  or(
    isNull(googleCopyWrites.sendingUntil),
    lte(googleCopyWrites.sendingUntil, now()),
  );

/** Google refused, and would again: it isn't a limit, or Google being down. */
export const staysRefused = (error: unknown) =>
  error instanceof GoogleNeedsPermission || refusedForGood(error);

/** Whether Google has a copy of the event on this calendar. */
export const isThere = async (
  db: Database,
  deps: Deps,
  googleCalendarId: string,
  googleId: string,
) => (await readCopy(db, deps, googleCalendarId, googleId)) !== null;

/** A write Google accepted, as the hashes HQ keeps of it. */
export type Written = { sentHash: string; returnedHash: string };

export const rememberWrite = (
  db: Database,
  eventId: string,
  written: Written,
) =>
  db
    .update(googleEventCopies)
    .set(written)
    .where(eq(googleEventCopies.eventId, eventId));

export type InvitingBody = Body & {
  attendees: {
    email: string;
    displayName: string;
    responseStatus: string;
  }[];
};

export const updatesTo = (tellGuests: boolean) =>
  `?sendUpdates=${tellGuests ? "all" : "none"}`;

export const writtenAs = (
  body: InvitingBody,
  answer: Omit<GoogleEvent, "id">,
) => ({
  sentHash: sentHash(body, body.attendees),
  returnedHash: detailsHash(answer),
});

export const EventPage = z.object({
  // What HQ's account may do with the calendar.
  accessRole: z.string().optional(),
  items: z.array(GoogleEvent).default([]),
  nextPageToken: z.string().optional(),
});

export async function listGoogleEvents(
  db: Database,
  deps: Deps,
  googleCalendarId: string,
  from?: Date,
): Promise<{ copies: GoogleEvent[]; isOwner: boolean }> {
  const copies: GoogleEvent[] = [];
  let isOwner = false;
  let pageToken: string | undefined;
  do {
    const query = new URLSearchParams({
      ...(from ? { timeMin: from.toISOString() } : {}),
      maxResults: "2500",
      ...(pageToken ? { pageToken } : {}),
    });
    const page = await request(
      db,
      deps,
      calendarUrl(googleCalendarId, `/events?${query}`),
      EventPage,
    );
    copies.push(...page.items);
    isOwner = page.accessRole === "owner";
    pageToken = page.nextPageToken;
  } while (pageToken);
  return { copies, isOwner };
}
