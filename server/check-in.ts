import { and, asc, desc, eq, gte, inArray, lte } from "drizzle-orm";
import {
  checkInWindow,
  type CheckInCloses,
  type CheckInOpens,
  type CheckInWindow,
} from "../lib/check-in-times.ts";
import { onlineOnly } from "../lib/locations.ts";
import { now } from "./clock.ts";
import { checkCode, makeCode, makePass, readCode } from "./check-in/codes.ts";
import type { Database } from "./db/index.ts";
import { chapterSettings, eventCheckIns, events } from "./db/schema.ts";
import { canCloseEvent } from "./closing.ts";
import { countsTowardProgress, notSuggested } from "./events.ts";
import type { Access } from "./permissions/check.ts";

// Reading check-in: the chapter's settings, who has checked in, and what a
// scanned code says. Changes go through server/actions/check-in.ts.

export const NEAR_METERS = [100, 250, 500] as const;
export type NearMeters = (typeof NEAR_METERS)[number];

export type CheckInSettings = {
  /** Scanning the organiser's QR code, with the location check. */
  qr: boolean;
  /** Sending a photo when scanning fails. */
  photo: boolean;
  /** Typing the code at online events. */
  typed: boolean;
  /** How near the organiser's screen counts as at the event. */
  nearMeters: NearMeters;
  /** Members not signed up are added to the list when they check in. */
  withoutSignUp: boolean;
};

export const CHECK_IN_SETTING_DEFAULTS: Readonly<CheckInSettings> = {
  qr: true,
  photo: true,
  typed: true,
  nearMeters: 250,
  withoutSignUp: false,
};

/** Their rows in chapter_settings, each saved as text. */
export const CHECK_IN_SETTING_ROWS = {
  qr: "checkInQr",
  photo: "checkInPhoto",
  typed: "checkInTyped",
  nearMeters: "checkInNearMeters",
  withoutSignUp: "checkInWithoutSignUp",
} as const satisfies Record<keyof CheckInSettings, string>;

export async function getCheckInSettings(
  db: Database,
): Promise<CheckInSettings> {
  const rows = new Map(
    (
      await db
        .select()
        .from(chapterSettings)
        .where(
          inArray(chapterSettings.name, Object.values(CHECK_IN_SETTING_ROWS)),
        )
    ).map((r) => [r.name, r.value]),
  );
  const flag = (key: "qr" | "photo" | "typed" | "withoutSignUp") => {
    const value = rows.get(CHECK_IN_SETTING_ROWS[key]);
    return value === undefined
      ? CHECK_IN_SETTING_DEFAULTS[key]
      : value === "true";
  };
  const near = Number(rows.get(CHECK_IN_SETTING_ROWS.nearMeters));
  return {
    qr: flag("qr"),
    photo: flag("photo"),
    typed: flag("typed"),
    nearMeters: NEAR_METERS.includes(near as NearMeters)
      ? (near as NearMeters)
      : CHECK_IN_SETTING_DEFAULTS.nearMeters,
    withoutSignUp: flag("withoutSignUp"),
  };
}

/** With no way to check in left on, the event page doesn't offer check-in. */
export function anyWayOn(settings: CheckInSettings): boolean {
  return settings.qr || settings.photo || settings.typed;
}

export type CheckInMethod = "qr" | "hand" | "photo" | "typed";
export type CheckIn = {
  memberId: string;
  method: CheckInMethod;
  at: Date;
};

/** Everyone checked in to the event, newest first. */
export async function listCheckIns(
  db: Database,
  eventId: string,
): Promise<CheckIn[]> {
  const rows = await db
    .select({
      memberId: eventCheckIns.memberId,
      method: eventCheckIns.method,
      at: eventCheckIns.at,
    })
    .from(eventCheckIns)
    .where(eq(eventCheckIns.eventId, eventId))
    .orderBy(desc(eventCheckIns.at), desc(eventCheckIns.memberId));
  return rows.map((r) => ({ ...r, method: r.method as CheckInMethod }));
}

/** When this member checked in to the event, or null. */
export async function memberCheckIn(
  db: Database,
  eventId: string,
  memberId: string,
): Promise<Date | null> {
  const [row] = await db
    .select({ at: eventCheckIns.at })
    .from(eventCheckIns)
    .where(
      and(
        eq(eventCheckIns.eventId, eventId),
        eq(eventCheckIns.memberId, memberId),
      ),
    );
  return row?.at ?? null;
}

/** Whoever can close the event runs its check-in. */
export function canRunCheckIn(
  access: Access,
  event: { organiserId: string | null; chairIds: string[] },
): boolean {
  return canCloseEvent(access, event);
}

type CheckInRow = {
  id: string;
  title: string;
  starts: Date;
  ends: Date;
  checkInOpens: CheckInOpens;
  checkInCloses: CheckInCloses;
  key: string;
  latitude: number | null;
  longitude: number | null;
  cancelledAt: Date | null;
  locations: { text: string }[];
  offersTypedCode: boolean;
};

const ROW = {
  id: events.id,
  title: events.title,
  starts: events.startsAt,
  ends: events.endsAt,
  checkInOpens: events.checkInOpens,
  checkInCloses: events.checkInCloses,
  key: events.checkInKey,
  latitude: events.checkInLatitude,
  longitude: events.checkInLongitude,
  cancelledAt: events.cancelledAt,
  locations: events.locations,
  offersTypedCode: events.offersTypedCode,
};

/**
 * The events whose code can be typed now: offering it, with check-in open.
 * In a steady order, so each keeps its own code as others open. Server only.
 */
export async function openTypedEvents(
  db: Database,
  at = now(),
): Promise<CheckInRow[]> {
  if (!(await getCheckInSettings(db)).typed) return [];
  // Check-in never opens more than 30 minutes before the start, nor after the end.
  const rows = await db
    .select(ROW)
    .from(events)
    .where(
      and(
        eq(events.offersTypedCode, true),
        countsTowardProgress,
        lte(events.startsAt, new Date(at.getTime() + 30 * 60_000)),
        gte(events.endsAt, at),
      ),
    )
    .orderBy(asc(events.startsAt), asc(events.id));
  return rows.map(asRow).filter((row) => windowOf(row, at).state === "open");
}

/**
 * What check-in needs of an event, its secret key included; null for one
 * that's only suggested. Server only.
 */
export async function checkInRow(
  db: Database,
  eventId: string,
): Promise<CheckInRow | null> {
  const [row] = await db
    .select(ROW)
    .from(events)
    .where(and(eq(events.id, eventId), notSuggested));
  return row ? asRow(row) : null;
}

function asRow(
  row: Omit<CheckInRow, "checkInOpens" | "checkInCloses"> & {
    checkInOpens: string;
    checkInCloses: string;
  },
): CheckInRow {
  return {
    ...row,
    checkInOpens: row.checkInOpens as CheckInOpens,
    checkInCloses: row.checkInCloses as CheckInCloses,
  };
}

export function windowOf(row: CheckInRow, at = now()): CheckInWindow {
  return checkInWindow(row, at);
}

/** The ways a member can check themselves in to this event. */
export function waysIn(
  settings: CheckInSettings,
  event: { locations: { text: string }[]; offersTypedCode: boolean },
) {
  const online = onlineOnly(event.locations);
  return {
    /** A call has no place to be near, so there is no location check. */
    online,
    scan: settings.qr,
    typed: settings.typed && event.offersTypedCode,
    photo: settings.photo && !online,
  };
}

/** The link the organiser's QR code holds at this moment. */
export async function currentCheckInPath(
  db: Database,
  eventId: string,
): Promise<string> {
  const row = await checkInRow(db, eventId);
  if (!row) throw new Error(`No event ${eventId}.`);
  return `/check-in/${makeCode(row.id, row.key, now())}`;
}

export type Scan =
  | { state: "ready"; eventId: string; title: string; pass: string }
  | { state: "expired" }
  | { state: "closed"; eventId: string; closesAt: Date }
  | { state: "not-open"; eventId: string; opensAt: Date }
  | { state: "off" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * What a member who opened a check-in link gets. A closed or unopened
 * window is said whatever the code, even for the event's own id, since
 * when check-in runs is no secret. Otherwise only a genuine, current code
 * gives a pass, which is this member's alone.
 */
export async function readScan(
  db: Database,
  memberId: string,
  code: string,
): Promise<Scan> {
  if (!(await getCheckInSettings(db)).qr) return { state: "off" };
  const eventId = UUID.test(code) ? code : readCode(code)?.eventId;
  const row = eventId ? await checkInRow(db, eventId) : null;
  if (!row) return { state: "expired" };
  const at = now();
  const window = windowOf(row, at);
  if (window.state === "closed") {
    return { state: "closed", eventId: row.id, closesAt: window.closesAt };
  }
  if (window.state === "not-open") {
    return { state: "not-open", eventId: row.id, opensAt: window.opensAt };
  }
  if (checkCode(code, row.key, at) !== "valid") return { state: "expired" };
  return {
    state: "ready",
    eventId: row.id,
    title: row.title,
    pass: makePass(row.id, memberId, row.key, at),
  };
}

/** Meters between two points on the Earth's surface. */
export function distanceMeters(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
