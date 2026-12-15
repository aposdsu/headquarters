import { TZDate } from "@date-fns/tz";
import { and, eq, lt } from "drizzle-orm";
import { getChapterSettings } from "../chapter-settings.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  memberBusySync,
  memberBusyTimes,
  signInMethods,
  members,
} from "../db/schema.ts";
import {
  CALENDAR_PROVIDER,
  loadOwnEvents,
  type GoogleEvent,
  type MemberGoogleDeps,
} from "./member-calendar.ts";

// The busy times behind the free-time heat map (#114, docs/adr/0008): start
// and end only, for the next 8 weeks, from the calendars a member shows.
// Refreshed when the member uses HQ (at most once an hour) and in the daily
// sweep. Nothing about an event but its time is kept.

export const BUSY_WEEKS = 8;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A member's times younger than this aren't read again when they use HQ. */
const FRESH_MS = 60 * 60 * 1000;

/** An all-day event's Google dates are midnight UTC; busy means the chapter's whole day. */
function busyRange(event: GoogleEvent, timeZone: string) {
  if (!event.allDay) return { start: event.start, end: event.end };
  const at = (d: Date) => {
    const [y, m, day] = d.toISOString().slice(0, 10).split("-").map(Number);
    return new TZDate(y!, m! - 1, day!, timeZone);
  };
  return { start: at(event.start), end: at(event.end) };
}

/**
 * Reads the member's shown calendars from Google and replaces the busy times
 * HQ keeps for them. A member who disconnected or whose access ended has
 * theirs deleted; when Google is slow or down, the old ones stay.
 */
export async function refreshBusyTimes(
  db: Database,
  memberId: string,
  deps: MemberGoogleDeps = {},
): Promise<{ status: "ok" | "not-connected" | "access-ended" | "failed" }> {
  const from = now();
  const to = new Date(from.getTime() + BUSY_WEEKS * 7 * DAY_MS);
  const own = await loadOwnEvents(db, memberId, { from, to }, deps);
  if (own.status === "failed") return { status: "failed" };
  if (own.status !== "ok") {
    await clearBusyTimes(db, memberId);
    return { status: own.status };
  }
  const { timeZone } = await getChapterSettings(db);
  const rows = own.events
    .filter((e) => e.busy)
    .map((e) => {
      const { start, end } = busyRange(e, timeZone);
      return {
        memberId,
        calendarId: e.calendarId,
        startsAt: new Date(start),
        endsAt: new Date(end),
      };
    });
  await db.transaction(async (tx) => {
    await tx
      .delete(memberBusyTimes)
      .where(eq(memberBusyTimes.memberId, memberId));
    if (rows.length) await tx.insert(memberBusyTimes).values(rows);
    await tx
      .insert(memberBusySync)
      .values({ memberId, syncedAt: now() })
      .onConflictDoUpdate({
        target: memberBusySync.memberId,
        set: { syncedAt: now() },
      });
  });
  return { status: "ok" };
}

/** Deletes a member's busy times and the mark that they're connected on the map. */
export async function clearBusyTimes(db: Database, memberId: string) {
  await db
    .delete(memberBusyTimes)
    .where(eq(memberBusyTimes.memberId, memberId));
  await db.delete(memberBusySync).where(eq(memberBusySync.memberId, memberId));
}

/** For a member using HQ: reads again unless they were read in the last hour. */
export async function refreshBusyTimesIfStale(
  db: Database,
  memberId: string,
  deps: MemberGoogleDeps = {},
) {
  const [connected] = await db
    .select({ id: signInMethods.id })
    .from(signInMethods)
    .innerJoin(members, eq(members.accountId, signInMethods.userId))
    .where(
      and(
        eq(members.id, memberId),
        eq(signInMethods.providerId, CALENDAR_PROVIDER),
      ),
    )
    .limit(1);
  if (!connected) return;
  const [sync] = await db
    .select({ syncedAt: memberBusySync.syncedAt })
    .from(memberBusySync)
    .where(eq(memberBusySync.memberId, memberId));
  if (sync && now().getTime() - sync.syncedAt.getTime() < FRESH_MS) return;
  await refreshBusyTimes(db, memberId, deps);
}

/** The daily sweep: every member with a connected calendar, one after another. */
export async function refreshAllBusyTimes(db: Database) {
  const connected = await db
    .select({ memberId: members.id, providerId: signInMethods.providerId })
    .from(signInMethods)
    .innerJoin(members, eq(members.accountId, signInMethods.userId));
  const ids = connected
    .filter((c) => c.providerId === CALENDAR_PROVIDER)
    .map((c) => c.memberId);
  // Anyone no longer connected loses what HQ kept.
  const kept = await db
    .select({ memberId: memberBusySync.memberId })
    .from(memberBusySync);
  for (const { memberId } of kept) {
    if (!ids.includes(memberId)) await clearBusyTimes(db, memberId);
  }
  for (const memberId of ids) await refreshBusyTimes(db, memberId);
  // Times that have already passed are of no use.
  await db.delete(memberBusyTimes).where(lt(memberBusyTimes.endsAt, now()));
}
