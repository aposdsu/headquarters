import { and, eq, inArray, isNull } from "drizzle-orm";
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
  windowOf,
  type CheckInMethod,
  type CheckInSettings,
} from "../check-in.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import { checkPass, makeCode, nextCodeAt } from "../check-in/codes.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  chapterSettings,
  eventChairs,
  eventCheckIns,
  events,
  eventSignUps,
  members,
} from "../db/schema.ts";
import { loadMemberNames } from "../members/name.ts";
import { loadPhotoUrls } from "../members/photos.ts";
import { loadAccess } from "../permissions/check.ts";
import {
  defineAction,
  defineRead,
  Forbidden,
  InvalidInput,
  NotFound,
  type Actor,
} from "./define.ts";

// Checking in to events: the organiser opening check-in, members scanning
// the code, checking people in by hand, and the chapter's check-in settings.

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
    .where(eq(events.id, eventId));
  if (!event) throw new NotFound("That event");
  // Placeholder copy, not yet worded by the designer.
  if (event.cancelledAt)
    throw new InvalidInput("", "This event was cancelled.");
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
    throw new Forbidden();
  }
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
  method: "qr" | "hand",
  by: string | null,
): Promise<string[]> {
  if (!memberIds.length) return [];
  const at = now();
  await tx
    .insert(eventSignUps)
    .values(memberIds.map((memberId) => ({ eventId, memberId })))
    .onConflictDoUpdate({
      target: [eventSignUps.eventId, eventSignUps.memberId],
      set: { cancelledAt: null },
    });
  const added = await tx
    .insert(eventCheckIns)
    .values(
      memberIds.map((memberId) => ({
        eventId,
        memberId,
        method,
        at,
        byMemberId: by,
      })),
    )
    .onConflictDoNothing()
    .returning({ memberId: eventCheckIns.memberId });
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

/** A member checking in with the pass a fresh code gave them, and their location. */
export const scanCheckIn = defineAction({
  name: "check-in.scan",
  input: z.object({
    eventId: z.uuid(),
    pass: z.string().trim().max(100),
    ...place,
  }),
  // Anyone who scanned a current code; the pass proves it.
  permission: "any-member",
  feature: FEATURE,
  run: async ({
    tx,
    actor,
    input,
  }): Promise<{
    id: string;
    title: string;
    outcome: ScanOutcome;
    at?: Date;
    distanceMeters?: number;
  }> => {
    const settings = await getCheckInSettings(tx);
    if (!settings.qr) throw new NotFound("QR check-in");
    const row = await checkInRow(tx, input.eventId);
    if (!row) throw new NotFound("That event");
    const result = (outcome: ScanOutcome, more = {}) => ({
      id: row.id,
      title: row.title,
      outcome,
      ...more,
    });
    const at = now();
    if (
      checkPass(input.pass, row.id, actor.memberId, row.key, at) !== "valid"
    ) {
      return result("expired");
    }
    const window = windowOf(row, at);
    // A pass from just before closing finds it closed, and so does a cancelled event's.
    if (row.cancelledAt || window.state !== "open") {
      return result("closed", { at: window.closesAt });
    }

    const [done] = await tx
      .select({ at: eventCheckIns.at })
      .from(eventCheckIns)
      .where(
        and(
          eq(eventCheckIns.eventId, row.id),
          eq(eventCheckIns.memberId, actor.memberId),
        ),
      );
    if (done) return result("already", { at: done.at });

    // Codes exist only once the screen has shared where it is, so a genuine
    // pass always has a place to be near.
    if (row.latitude === null || row.longitude === null) {
      return result("expired");
    }
    const distance = Math.round(
      distanceMeters(
        { latitude: row.latitude, longitude: row.longitude },
        input,
      ),
    );
    if (distance > settings.nearMeters) {
      // To the nearest 100 m: enough to tell the member how far off they
      // are, too rough to pin down the organiser by trying again and again.
      return result("too-far", {
        distanceMeters: Math.max(100, Math.round(distance / 100) * 100),
      });
    }

    const [signUp] = await tx
      .select({ cancelledAt: eventSignUps.cancelledAt })
      .from(eventSignUps)
      .where(
        and(
          eq(eventSignUps.eventId, row.id),
          eq(eventSignUps.memberId, actor.memberId),
        ),
      );
    const signedUp = signUp !== undefined && signUp.cancelledAt === null;
    if (!signedUp && !settings.withoutSignUp) {
      return result("not-signed-up");
    }
    const added = await checkIn(tx, row.id, [actor.memberId], "qr", null);
    // A second scan racing the first finds it done.
    if (!added.length) return result("already", { at });
    return result(signedUp ? "checked-in" : "added", { at });
  },
  audit: (_input, scan) =>
    scan.outcome === "checked-in" || scan.outcome === "added"
      ? {
          summary: "Checked in to an event",
          recordType: "event",
          recordId: scan.id,
          recordName: scan.title,
        }
      : null,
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
      .where(inArray(members.id, ids));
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

export const saveCheckInSettings = defineAction({
  name: "check-in.settings",
  input: z.object({
    qr: z.boolean(),
    photo: z.boolean(),
    typed: z.boolean(),
    nearMeters: z.union(NEAR_METERS.map((m) => z.literal(m))),
    withoutSignUp: z.boolean(),
  }) satisfies z.ZodType<CheckInSettings>,
  permission: "change-chapter-settings",
  feature: FEATURE,
  run: async ({ tx, input }) => {
    for (const key of Object.keys(
      CHECK_IN_SETTING_ROWS,
    ) as (keyof CheckInSettings)[]) {
      const name = CHECK_IN_SETTING_ROWS[key];
      const value = String(input[key]);
      await tx
        .insert(chapterSettings)
        .values({ name, value })
        .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
    }
    return input;
  },
  audit: (settings) => ({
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
    const [{ timeZone }, settings, checkIns, signUps] = await Promise.all([
      getChapterSettings(db),
      getCheckInSettings(db),
      listCheckIns(db, row.id),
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
    const [names, photos] = await Promise.all([
      loadMemberNames(db, ids),
      loadPhotoUrls(db, ids, "small"),
    ]);
    const window = windowOf(row, at);
    const clock = (d: Date) => formatChapterTime(d, timeZone, "h:mm a");
    // The code shows while check-in is open, once the screen has said where
    // it is: members are checked against that place.
    const scanning = window.state === "open" && settings.qr;
    const placed = row.latitude !== null && row.longitude !== null;
    return {
      title: row.title,
      state: window.state,
      opens: clock(window.opensAt),
      closes: clock(window.closesAt),
      scanning,
      code:
        scanning && placed
          ? {
              path: `/check-in/${makeCode(row.id, row.key, at)}`,
              msLeft: nextCodeAt(at).getTime() - at.getTime(),
            }
          : null,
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
