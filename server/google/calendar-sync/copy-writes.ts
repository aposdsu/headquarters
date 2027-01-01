import { type GooglePlace } from "../../calendars.ts";
import type { Database } from "../../db/index.ts";
import { events } from "../../db/schema.ts";
import { GoogleConnectionBroken, GoogleRequestFailed } from "../client.ts";
import {
  Anything,
  type Deps,
  calendarUrl,
  eventUrl,
  googleEventId,
  isGone,
  request,
} from "./google-api.ts";
import {
  Copy,
  type InvitingBody,
  type Written,
  hasEnded,
  isThere,
  noteEnded,
  noteSending,
  rememberWrite,
  staysRefused,
  updatesTo,
  writtenAs,
} from "./event-copies.ts";
import { isOpen, noteIfHidden, takeOff } from "./calendar-sharing.ts";

/** Google has a copy that wasn't there when HQ looked. */
export class CopyAppeared extends GoogleRequestFailed {
  constructor() {
    super(409, "duplicate");
    this.name = "CopyAppeared";
  }
}

/**
 * With an `etag`, Google takes the write only while its copy is still that
 * version, so a guest who answers after HQ read the answers keeps theirs.
 */
async function replaceCopy(
  db: Database,
  deps: Deps,
  googleCalendarId: string,
  body: InvitingBody,
  tellGuests: boolean,
  { etag, once }: { etag?: string; once?: boolean } = {},
): Promise<Written> {
  const answer = await request(
    db,
    deps,
    eventUrl(googleCalendarId, body.id, updatesTo(tellGuests)),
    Copy,
    { method: "PUT", body, headers: etag ? { "If-Match": etag } : {}, once },
  );
  return writtenAs(body, answer);
}

/**
 * Replaces a copy that's there, telling its guests, and makes none when it
 * isn't. Answers whether it was there.
 */
export async function updateCopy(
  db: Database,
  deps: Deps,
  eventId: string,
  googleCalendarId: string,
  body: InvitingBody,
  etag?: string,
): Promise<boolean> {
  const sending = await noteSending(db, eventId, googleCalendarId);
  try {
    const written = await replaceCopy(db, deps, googleCalendarId, body, true, {
      etag,
    });
    await rememberWrite(db, eventId, written);
  } catch (error) {
    if (hasEnded(error)) {
      await noteEnded(db, eventId, googleCalendarId, sending, false);
    }
    if (!isGone(error)) throw error;
    return false;
  }
  await noteEnded(db, eventId, googleCalendarId, sending, true);
  return true;
}

/**
 * Moves the event's copy, guests and all, from one calendar to another. A copy
 * leaving a public calendar for a private one goes even when Google won't move
 * it, since who can see it matters more than its guests' answers: it's taken off
 * the public one here, and written to its own next. A failure that may pass gets
 * one more try first, so a hiccup doesn't cost the answers.
 */
export async function moveCopy(
  db: Database,
  deps: Deps,
  eventId: string,
  from: string,
  to: GooglePlace & { googleCalendarId: string },
  triedOnce = false,
): Promise<void> {
  const googleId = googleEventId(eventId);
  const drop = async () => {
    await takeOff(db, deps, eventId, from, false);
  };
  try {
    await request(
      db,
      deps,
      eventUrl(
        from,
        googleId,
        // The write after it tells the guests what changed.
        `/move?destination=${encodeURIComponent(to.googleCalendarId)}&sendUpdates=none`,
      ),
      Anything,
      { method: "POST" },
    );
  } catch (error) {
    // One is there already, so it's written over and this one goes.
    if (error instanceof GoogleRequestFailed && error.status === 409) {
      return drop();
    }
    if (!isGone(error)) {
      if (
        to.isPublic ||
        error instanceof GoogleConnectionBroken ||
        !(await isOpen(db, deps, from))
      ) {
        throw error;
      }
      if (!triedOnce && !staysRefused(error)) {
        return moveCopy(db, deps, eventId, from, to, true);
      }
      return drop();
    }
    // Not there to move, as when its calendar was deleted: it's written to its
    // calendar next.
    if (!(await isThere(db, deps, from, googleId))) {
      await noteIfHidden(db, deps, eventId, from);
      return;
    }
    // The calendar it's going to is missing. It stays where it is until that
    // one is made again, unless anyone could read it there (syncEvent).
    throw error;
  }
}

/**
 * Replaces Google's copy with `body`, or makes it under HQ's id when it isn't
 * there, so a repeat never makes a second copy. When told to, Google emails the
 * guests: an invitation to anyone new, and the change to everyone else.
 */
export async function writeEvent(
  db: Database,
  deps: Deps,
  googleCalendarId: string,
  body: InvitingBody,
  tellGuests: boolean,
  {
    etag,
    isDeleted,
    isMissing,
  }: { etag?: string; isDeleted: boolean; isMissing: boolean },
): Promise<Written> {
  const put = (how: { etag?: string; once?: boolean }) =>
    replaceCopy(db, deps, googleCalendarId, body, tellGuests, how);
  // A deleted copy has a version too, but Google doesn't say whether it honors
  // one there, so HQ sends none. After a 5xx, asking again could then bring the
  // copy back twice and email the guests twice. It's asked once, and the next
  // delivery looks at what's there first.
  const bringBack = { once: true };
  if (!isMissing) {
    try {
      return await put(isDeleted ? bringBack : { etag });
    } catch (error) {
      if (!isGone(error)) throw error;
    }
  }
  try {
    const answer = await request(
      db,
      deps,
      calendarUrl(googleCalendarId, `/events${updatesTo(tellGuests)}`),
      Copy,
      { method: "POST", body },
    );
    return writtenAs(body, answer);
  } catch (error) {
    if (!(error instanceof GoogleRequestFailed && error.status === 409))
      throw error;
    // It's there now: a 5xx came after Google had made it, or an earlier write
    // landed late. The event starts over from that copy.
    if (await isThere(db, deps, googleCalendarId, body.id))
      throw new CopyAppeared();
    // Google keeps a deleted event's id, so that copy is brought back.
    return put(bringBack);
  }
}
