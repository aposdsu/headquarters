import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  anyWayOn,
  canRunCheckIn,
  CHECK_IN_SETTING_ROWS,
  checkInRow,
  distanceMeters,
  getCheckInSettings,
  NEAR_METERS,
  listCheckIns,
  openTypedEvents,
  waysIn,
  windowOf,
  type CheckInMethod,
  type CheckInSettings,
} from "../check-in.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import {
  checkPass,
  codeStep,
  makeCode,
  matchTypedCode,
  nextCodeAt,
  typedCodes,
} from "../check-in/codes.ts";
import { now } from "../clock.ts";
import { followEventChat } from "../messages/event-chats.ts";
import type { Database } from "../db/index.ts";
import {
  chapterSettings,
  eventChairs,
  eventCheckIns,
  events,
  eventSignUps,
  members,
  storedFiles,
} from "../db/schema.ts";
import { linkKind } from "../../lib/locations.ts";
import { refuseChangedSince } from "./changed-since.ts";
import {
  canSeeEvent,
  getEvent,
  mayJoinEvent,
  notSuggested,
} from "../events.ts";
import { removeStoredFileAfterCommit } from "../storage/files.ts";
import { loadMemberNames } from "../members/name.ts";
import { loadPhotoUrls } from "../members/photos.ts";
import { loadAccess } from "../permissions/check.ts";
import {
  defineAction,
  defineRead,
  InvalidInput,
  NotFound,
  type Actor,
} from "./define.ts";
import { eventRefusal } from "./event-refusal.ts";
import { allIn } from "../in-turn.ts";

// Checking in to events: the organiser opening check-in, members scanning
// the code, typing it or sending a photo, checking people in by hand, and
// the chapter's check-in settings.

const FEATURE = "check-in";

const place = {
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
};

/** The event, refusing anyone who doesn't run its check-in. */
async function forRunning(tx: Database, actor: Actor, eventId: string) {
  const [event] = await tx
    .select({
      id: events.id,
      title: events.title,
      organiserId: events.organiserMemberId,
      cancelledAt: events.cancelledAt,
    })
    .from(events)
    .where(and(eq(events.id, eventId), notSuggested));
  if (!event) throw new NotFound("That event");
  const chairs = await tx
    .select({ memberId: eventChairs.memberId })
    .from(eventChairs)
    .where(eq(eventChairs.eventId, eventId));
  const access = await loadAccess(tx, actor.memberId);
  if (
    !canRunCheckIn(access, {
      organiserId: event.organiserId,
      chairIds: chairs.map((c) => c.memberId),
    })
  ) {
    throw eventRefusal(access, await getEvent(tx, eventId));
  }
  // Placeholder copy, not yet worded by the designer.
  if (event.cancelledAt)
    throw new InvalidInput("", "This event was cancelled.");
  return event;
}

/**
 * Checks members in, once each, and puts anyone not on the list onto it.
 * Returns who was newly checked in.
 */
async function checkIn(
  tx: Database,
  eventId: string,
  memberIds: string[],
  method: CheckInMethod,
  by: string | null,
  photoFileId: string | null = null,
): Promise<string[]> {
  if (!memberIds.length) return [];
  const at = now();
  const signedUp = await tx
    .insert(eventSignUps)
    .values(memberIds.map((memberId) => ({ eventId, memberId })))
    .onConflictDoUpdate({
      target: [eventSignUps.eventId, eventSignUps.memberId],
      set: { cancelledAt: null },
      setWhere: isNotNull(eventSignUps.cancelledAt),
    })
    .returning({ memberId: eventSignUps.memberId });
  const added = await tx
    .insert(eventCheckIns)
    .values(
      memberIds.map((memberId) => ({
        eventId,
        memberId,
        method,
        at,
        byMemberId: by,
        photoFileId,
      })),
    )
    .onConflictDoNothing()
    .returning({ memberId: eventCheckIns.memberId });
  if (signedUp.length > 0)
    await followEventChat(
      tx,
      eventId,
      signedUp.map((one) => one.memberId),
    );
  return added.map((a) => a.memberId);
}

/**
 * The organiser's check-in screen opening, with where it is: the point
 * members must be near to check in with the code.
 */
export const openCheckIn = defineAction({
  name: "check-in.open",
  input: z.object({ eventId: z.uuid(), ...place }),
  // The organiser, the event's chairs and anyone who can close events;
  // checked against the event in `run`.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const event = await forRunning(tx, actor, input.eventId);
    await tx
      .update(events)
      .set({
        checkInLatitude: input.latitude,
        checkInLongitude: input.longitude,
      })
      .where(eq(events.id, event.id));
    return event;
  },
  audit: (_input, event) => ({
    summary: "Opened check-in",
    recordType: "event",
    recordId: event.id,
    recordName: event.title,
  }),
});

export type ScanOutcome =
  | "checked-in"
  | "already"
  | "added"
  | "too-far"
  | "not-signed-up"
  | "closed"
  | "expired";

/** When the member checked in, if they have. */
async function checkedInAt(tx: Database, eventId: string, memberId: string) {
  const [done] = await tx
    .select({ at: eventCheckIns.at })
    .from(eventCheckIns)
    .where(
      and(
        eq(eventCheckIns.eventId, eventId),
        eq(eventCheckIns.memberId, memberId),
      ),
    );
  return done?.at ?? null;
}

async function onList(tx: Database, eventId: string, memberId: string) {
  const [signUp] = await tx
    .select({ cancelledAt: eventSignUps.cancelledAt })
    .from(eventSignUps)
    .where(
      and(
        eq(eventSignUps.eventId, eventId),
        eq(eventSignUps.memberId, memberId),
      ),
    );
  return signUp !== undefined && signUp.cancelledAt === null;
}

/** A member checking in with the pass a fresh code gave them, and their location. */
export const scanCheckIn = defineAction({
  name: "check-in.scan",
  input: z.object({
    eventId: z.uuid(),
    pass: z.string().trim().max(100),
    // Left out at an event that only meets on a call.
    latitude: place.latitude.optional(),
    longitude: place.longitude.optional(),
  }),
  // Anyone who scanned a current code; the pass proves it.
  permission: "any-member",
  feature: FEATURE,
  run: async ({
    tx,
    actor,
    input,
  }): Promise<
    | { outcome: "expired" }
    | {
        id: string;
        title: string;
        outcome: ScanOutcome;
        at?: Date;
        distanceMeters?: number;
      }
  > => {
    const settings = await getCheckInSettings(tx);
    if (!settings.qr) throw new NotFound("QR check-in");
    const row = await checkInRow(tx, input.eventId);
    const at = now();
    const pass = row
      ? checkPass(input.pass, row.id, actor.memberId, row.key, at)
      : "forged";
    // A pass HQ never gave this member says nothing about the event, not even
    // whether there is one: they may not be allowed to see it.
    if (!row || pass === "forged") return { outcome: "expired" };
    const result = (outcome: ScanOutcome, more = {}) => ({
      id: row.id,
      title: row.title,
      outcome,
      ...more,
    });
    // First, so trying again after an answer that got lost says they're in,
    // even once their scan has expired or check-in has closed.
    const done = await checkedInAt(tx, row.id, actor.memberId);
    if (done) return result("already", { at: done });
    if (pass !== "valid") return result("expired");
    const window = windowOf(row, at);
    // A pass from just before closing finds it closed, and so does a cancelled event's.
    if (row.cancelledAt || window.state !== "open") {
      return result("closed", { at: window.closesAt });
    }

    if (!waysIn(settings, row).online) {
      // Codes exist only once the screen has shared where it is, so a genuine
      // pass always has a place to be near.
      if (row.latitude === null || row.longitude === null) {
        return result("expired");
      }
      const { latitude, longitude } = input;
      if (latitude === undefined || longitude === undefined) {
        throw new InvalidInput("latitude", "Share your location to check in.");
      }
      const distance = Math.round(
        distanceMeters(
          { latitude: row.latitude, longitude: row.longitude },
          { latitude, longitude },
        ),
      );
      if (distance > settings.nearMeters) {
        // To the nearest 100 m: enough to tell the member how far off they
        // are, too rough to pin down the organiser by trying again and again.
        return result("too-far", {
          distanceMeters: Math.max(100, Math.round(distance / 100) * 100),
        });
      }
    }

    const signedUp = await onList(tx, row.id, actor.memberId);
    if (!signedUp && !settings.withoutSignUp) {
      return result("not-signed-up");
    }
    const added = await checkIn(tx, row.id, [actor.memberId], "qr", null);
    // A second scan racing the first finds it done.
    if (!added.length) return result("already", { at });
    return result(signedUp ? "checked-in" : "added", { at });
  },
  audit: (_input, scan) =>
    "id" in scan && (scan.outcome === "checked-in" || scan.outcome === "added")
      ? {
          summary: "Checked in to an event",
          recordType: "event",
          recordId: scan.id,
          recordName: scan.title,
        }
      : null,
});

export type SelfOutcome =
  "checked-in" | "already" | "added" | "not-signed-up" | "closed" | "expired";

/**
 * The event a member is checking themselves in to by photo or typed code,
 * and why they can't, if they can't.
 */
async function selfCheckIn(tx: Database, actor: Actor, eventId: string) {
  const settings = await getCheckInSettings(tx);
  const row = await checkInRow(tx, eventId);
  if (!row) throw new NotFound("That event");
  const at = now();
  const window = windowOf(row, at);
  return {
    row,
    at,
    settings,
    ways: waysIn(settings, row),
    closesAt: window.closesAt,
    closed: row.cancelledAt !== null || window.state !== "open",
    done: await checkedInAt(tx, row.id, actor.memberId),
    signedUp: await onList(tx, row.id, actor.memberId),
  };
}

type SelfResult = {
  id: string;
  title: string;
  outcome: SelfOutcome;
  at?: Date;
};

const selfAudit = (summary: string) => (_input: unknown, result: SelfResult) =>
  result.outcome === "checked-in" || result.outcome === "added"
    ? {
        summary,
        recordType: "event",
        recordId: result.id,
        recordName: result.title,
      }
    : null;

/**
 * A member typing the code from an organiser's screen. The code alone says
 * which event, among those with check-in open. No location check, so only the
 * typed code counts here, never what the QR code holds.
 */
export const checkInByCode = defineAction({
  name: "check-in.typed",
  input: z.object({ code: z.string().trim().max(20) }),
  // Anyone who can read a current code off an organiser's screen.
  permission: "any-member",
  feature: FEATURE,
  run: async ({
    tx,
    actor,
    input,
  }): Promise<
    | { outcome: "none-open" | "expired" }
    | (SelfResult & { place: string | null })
  > => {
    const at = now();
    const open = await openTypedEvents(tx, at);
    if (!open.length) return { outcome: "none-open" };
    const eventId = matchTypedCode(input.code, open, at);
    if (!eventId) return { outcome: "expired" };
    const found = await selfCheckIn(tx, actor, eventId);
    const { row } = found;
    const result = (outcome: SelfOutcome, when?: Date) => ({
      id: row.id,
      title: row.title,
      place: row.locations.find((l) => !linkKind(l.text))?.text ?? null,
      outcome,
      at: when,
    });
    if (found.done) return result("already", found.done);
    if (!found.signedUp && !found.settings.withoutSignUp) {
      return result("not-signed-up");
    }
    const added = await checkIn(tx, row.id, [actor.memberId], "typed", null);
    if (!added.length) return result("already", at);
    return result(found.signedUp ? "checked-in" : "added", at);
  },
  audit: (_input, typed) =>
    "id" in typed
      ? selfAudit("Checked in to an event with the typed code")(_input, typed)
      : null,
});

/**
 * A member who couldn't scan checking in with a photo they've uploaded, for
 * whoever closes the event to review.
 */
export const checkInByPhoto = defineAction({
  name: "check-in.photo",
  input: z.object({ eventId: z.uuid(), fileId: z.uuid() }),
  // Anyone on the list, or anyone at all where walk-ins are allowed.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }): Promise<SelfResult> => {
    const found = await selfCheckIn(tx, actor, input.eventId);
    const { row, at } = found;
    if (!found.ways.photo) throw new NotFound("Photo check-in");
    let mayWalkIn = false;
    if (!found.signedUp) {
      const event = await getEvent(tx, row.id);
      const access = await loadAccess(tx, actor.memberId);
      if (!event || !canSeeEvent(access, event)) {
        throw new NotFound("That event");
      }
      mayWalkIn = found.settings.withoutSignUp && mayJoinEvent(access, event);
    }
    const [file] = await tx
      .select()
      .from(storedFiles)
      .where(
        and(
          eq(storedFiles.id, input.fileId),
          eq(storedFiles.kind, "check-in-photo"),
          eq(storedFiles.belongsToType, "event"),
          eq(storedFiles.belongsToId, row.id),
          eq(storedFiles.uploadedBy, actor.memberId),
          isNotNull(storedFiles.confirmedAt),
          isNull(storedFiles.deletedAt),
        ),
      );
    if (!file) throw new NotFound("That upload");
    const result = (outcome: SelfOutcome, when?: Date) => ({
      id: row.id,
      title: row.title,
      outcome,
      at: when,
    });
    // A photo that checks no one in isn't kept. One already on their
    // check-in stays for the closer.
    const refuse = async (outcome: SelfOutcome, when?: Date) => {
      const [linked] = await tx
        .select({ id: eventCheckIns.memberId })
        .from(eventCheckIns)
        .where(eq(eventCheckIns.photoFileId, file.id));
      if (!linked) {
        await removeStoredFileAfterCommit(
          tx,
          file,
          actor.memberId,
          "The photo checked no one in",
        );
      }
      return result(outcome, when);
    };
    if (found.closed) return refuse("closed", found.closesAt);
    if (found.done) return refuse("already", found.done);
    if (!found.signedUp && !mayWalkIn) return refuse("not-signed-up");
    const added = await checkIn(
      tx,
      row.id,
      [actor.memberId],
      "photo",
      null,
      file.id,
    );
    if (!added.length) return refuse("already", at);
    return result(found.signedUp ? "checked-in" : "added", at);
  },
  audit: selfAudit("Sent a check-in photo"),
});

/** The organiser, a chair or a closer checking members in, whether check-in is open or not. */
export const checkInByHand = defineAction({
  name: "check-in.by-hand",
  input: z.object({
    eventId: z.uuid(),
    memberIds: z.array(z.uuid()).min(1).max(500),
  }),
  // The organiser, the event's chairs and anyone who can close events;
  // checked against the event in `run`.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const event = await forRunning(tx, actor, input.eventId);
    const ids = [...new Set(input.memberIds)];
    const found = await tx
      .select({ id: members.id })
      .from(members)
      .where(and(inArray(members.id, ids), isNull(members.deletedAt)));
    if (found.length !== ids.length) throw new NotFound("That member");
    const added = await checkIn(tx, event.id, ids, "hand", actor.memberId);
    return { ...event, count: added.length };
  },
  audit: (_input, event) =>
    event.count
      ? {
          summary:
            event.count === 1
              ? "Checked someone in by hand"
              : `Checked ${event.count} people in by hand`,
          recordType: "event",
          recordId: event.id,
          recordName: event.title,
        }
      : null,
});

const checkInSettings = z.object({
  qr: z.boolean(),
  photo: z.boolean(),
  typed: z.boolean(),
  nearMeters: z.union(NEAR_METERS.map((m) => z.literal(m))),
  withoutSignUp: z.boolean(),
}) satisfies z.ZodType<CheckInSettings>;

export const saveCheckInSettings = defineAction({
  name: "check-in.settings",
  // Only the settings that change, with what the page showed for them, so a
  // page that's out of date can't undo someone else's change.
  input: checkInSettings.partial().extend({
    loaded: checkInSettings.partial().optional(),
  }),
  permission: "change-chapter-settings",
  feature: FEATURE,
  run: async ({ tx, input: { loaded, ...input } }) => {
    const before = await getCheckInSettings(tx);
    refuseChangedSince(input, loaded, before);
    for (const key of Object.keys(input) as (keyof typeof input)[]) {
      if (input[key] === undefined) continue;
      const name = CHECK_IN_SETTING_ROWS[key];
      const value = String(input[key]);
      await tx
        .insert(chapterSettings)
        .values({ name, value })
        .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
    }
    return { ...before, ...input };
  },
  audit: (_input, settings) => ({
    summary: anyWayOn(settings)
      ? "Changed the check-in settings"
      : "Turned off every way to check in",
    recordType: "chapter-settings",
    recordId: "check-in",
    recordName: "Check-in",
  }),
});

export type ScreenRow = {
  memberId: string;
  name: string;
  initials: string;
  photoUrl: string | null;
  method: CheckInMethod;
  /** "9:02 AM" in the chapter's time zone. */
  time: string;
};

/**
 * What the organiser's check-in screen shows now: the code while check-in
 * is open, who has checked in, newest first, and how many signed up. The
 * screen asks again every few seconds.
 */
export const checkInScreen = defineRead({
  input: z.object({ eventId: z.uuid() }),
  // The organiser, the event's chairs and anyone who can close events;
  // checked against the event in `run`.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ db, actor, input }) => {
    await forRunning(db, actor, input.eventId);
    const row = await checkInRow(db, input.eventId);
    if (!row) throw new NotFound("That event");
    const at = now();
    const [{ timeZone }, settings, checkIns, signUps] = await allIn(db, [
      async () => getChapterSettings(db),
      async () => getCheckInSettings(db),
      async () => listCheckIns(db, row.id),
      async () =>
        db
          .select({ memberId: eventSignUps.memberId })
          .from(eventSignUps)
          .where(
            and(
              eq(eventSignUps.eventId, row.id),
              isNull(eventSignUps.cancelledAt),
            ),
          ),
    ]);
    const ids = checkIns.map((c) => c.memberId);
    const [names, photos] = await allIn(db, [
      async () => loadMemberNames(db, ids),
      async () => loadPhotoUrls(db, ids, "small"),
    ]);
    const window = windowOf(row, at);
    const clock = (d: Date) => formatChapterTime(d, timeZone, "h:mm a");
    // The code shows while check-in is open, once the screen has said where
    // it is: members are checked against that place.
    const open = window.state === "open";
    const ways = waysIn(settings, row);
    const scanning = open && ways.scan;
    // A call has no place to be near, so its code needs none.
    const placed =
      ways.online || (row.latitude !== null && row.longitude !== null);
    const path =
      scanning && placed ? `/check-in/${makeCode(row.id, row.key, at)}` : null;
    const typed =
      open && ways.typed
        ? (typedCodes(await openTypedEvents(db, at), codeStep(at)).get(
            row.id,
          ) ?? null)
        : null;
    return {
      title: row.title,
      state: window.state,
      opens: clock(window.opensAt),
      closes: clock(window.closesAt),
      scanning,
      online: ways.online,
      /** How long until the codes change. */
      msLeft: nextCodeAt(at).getTime() - at.getTime(),
      /** What the screen shows: the QR code's link, the code to type, or both. */
      code: path || typed ? { path, typed } : null,
      rows: checkIns.map((c): ScreenRow => {
        const name = names.get(c.memberId);
        return {
          memberId: c.memberId,
          name: name?.name ?? "",
          initials: name?.initials ?? "",
          photoUrl: photos.get(c.memberId) ?? null,
          method: c.method,
          time: clock(c.at),
        };
      }),
      signedUp: signUps.length,
    };
  },
});
