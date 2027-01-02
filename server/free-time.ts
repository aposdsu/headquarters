import { TZDate } from "@date-fns/tz";
import { addDays, addMinutes, format } from "date-fns";
import { and, asc, eq, gt, inArray, isNull, lt, notExists } from "drizzle-orm";
import { z } from "zod";
import type { Audience } from "../lib/audience.ts";
import { FIRST_HOUR, heatStep, SLOTS } from "../lib/heat.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import type { ActionResult, Actor } from "./actions/define.ts";
import { heldToday, reachedMembers } from "./audience.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  groups,
  notBusyGoogleCalendars,
  memberBusyTimes,
  members,
  positions,
  signInMethods,
} from "./db/schema.ts";
import { BUSY_WEEKS } from "./google/busy-times.ts";
import { firstClash } from "./calendar-view.ts";
import type { EventDetail } from "./events.ts";
import {
  CALENDAR_PROVIDER,
  loadOwnEvents,
  type MemberGoogleDeps,
} from "./google/member-calendar.ts";
import { isOn } from "./features/check.ts";
import {
  can,
  editsACalendar,
  loadAccess,
  type Access,
} from "./permissions/check.ts";
import { loadPositionNames } from "./position-names.ts";
import { allIn } from "./in-turn.ts";

// The free-time heat map: for each half hour of
// a week, how many of the chosen people are free, from those who connected a
// Google Calendar. Counts only: nothing in the map returns a member or an
// event.

export { heatStep, SLOTS };
export type { Audience };

export type Choices = {
  accountTypes: { id: string; name: string }[];
  groups: { id: string; name: string }[];
  positions: {
    id: string;
    name: string;
    /** Its name where its group isn't shown, as `loadPositionNames` has it. */
    called: string;
    groupName: string;
  }[];
};

/** What an officer can choose from. */
export async function loadChoices(db: Database): Promise<Choices> {
  const [types, allGroups, allPositions, called] = await allIn(db, [
    async () =>
      db
        .select({ id: accountTypes.id, name: accountTypes.name })
        .from(accountTypes)
        .orderBy(asc(accountTypes.name)),
    async () =>
      db
        .select({ id: groups.id, name: groups.name })
        .from(groups)
        .where(isNull(groups.deletedAt))
        .orderBy(asc(groups.name)),
    async () =>
      db
        .select({
          id: positions.id,
          name: positions.name,
          groupName: groups.name,
        })
        .from(positions)
        .innerJoin(groups, eq(groups.id, positions.groupId))
        .where(isNull(positions.deletedAt))
        .orderBy(asc(groups.name), asc(positions.name)),
    async () => loadPositionNames(db, { deleted: false }),
  ]);
  return {
    accountTypes: types,
    groups: allGroups,
    positions: allPositions.map((p) => ({
      ...p,
      called: called.get(p.id) ?? p.name,
    })),
  };
}

/** The members the choices reach today, each once: nobody by position between terms. */
export async function resolveAudience(
  db: Database,
  audience: Audience,
): Promise<string[]> {
  return reachedMembers(db, audience, ...(await heldToday(db)));
}

/** One half hour of the map: when it starts, and how many people are free (null once it has passed). */
export type Cell = { start: Date; free: number | null };

export type WeekRange = {
  /** The week's first day (a Sunday), "yyyy-MM-dd". */
  weekStart: string;
  /** This week's Sunday, and the last week HQ looks at. */
  firstWeek: string;
  lastWeek: string;
  timeZone: string;
};

/** The Sunday on or before a "yyyy-MM-dd" date, in the chapter's time zone. */
function sundayOf(date: string, timeZone: string): string {
  const day = new TZDate(`${date}T12:00:00`, timeZone);
  return format(addDays(day, -day.getDay()), "yyyy-MM-dd");
}

/**
 * The week to show: the Sunday on or before `week`, kept within this week and
 * the last week HQ reads (8 weeks ahead).
 */
export async function weekRange(
  db: Database,
  week?: string,
): Promise<WeekRange> {
  const { timeZone } = await getChapterSettings(db);
  const firstWeek = sundayOf(chapterToday(timeZone), timeZone);
  const lastWeek = format(
    addDays(
      new TZDate(`${firstWeek}T12:00:00`, timeZone),
      (BUSY_WEEKS - 2) * 7,
    ),
    "yyyy-MM-dd",
  );
  let weekStart = week ? sundayOf(week, timeZone) : firstWeek;
  if (weekStart < firstWeek) weekStart = firstWeek;
  if (weekStart > lastWeek) weekStart = lastWeek;
  return { weekStart, firstWeek, lastWeek, timeZone };
}

const Input = z.object({
  accountTypeIds: z.array(z.uuid()).max(200).default([]),
  groupIds: z.array(z.uuid()).max(200).default([]),
  positionIds: z.array(z.uuid()).max(200).default([]),
  weekStart: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date such as 2027-02-07.")
    .refine((d) => !isNaN(Date.parse(d)), "Not a date.")
    .optional(),
});

export type FreeTimeAnswer = {
  /** How many people the choices reach. */
  members: number;
  /** How many of them connected Google Calendar. */
  connected: number;
  /** The week's half hours, Sunday first, 7:00 AM to 11:00 PM. */
  cells: Cell[];
};

/**
 * Whether they look for free time: Edit all calendars, or a calendar's
 * editors while events, which that edit access belongs to, is on.
 */
export async function findsFreeTime(
  db: Database,
  access: Access,
): Promise<boolean> {
  if (can(access, "edit-all-calendars")) return true;
  return editsACalendar(access) && (await isOn(db, "events", access));
}

/**
 * How many of the chosen people are free in each half hour of a week, from
 * those who connected Google Calendar. Reads only what HQ
 * kept, never Google, and returns counts: no member and no event. Needs
 * `findsFreeTime` and the `calendar-reading` switch. A connected member
 * whose busy times haven't been read yet counts as free.
 */
export async function getFreeTime(
  db: Database,
  actor: Actor | null,
  raw: unknown,
): Promise<ActionResult<FreeTimeAnswer>> {
  if (!actor) return { ok: false, error: "not-signed-in" };
  const access = await loadAccess(db, actor.memberId);
  if (!(await isOn(db, "calendar-reading", access))) {
    return { ok: false, error: "not-found" };
  }
  const parsed = Input.safeParse(raw);
  if (!parsed.success) {
    const { fieldErrors, formErrors } = z.flattenError(parsed.error);
    return {
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        ...(formErrors.length ? { "": formErrors } : {}),
        ...(fieldErrors as Record<string, string[]>),
      },
    };
  }
  if (!(await findsFreeTime(db, access))) {
    return { ok: false, error: "forbidden" };
  }

  const input = parsed.data;
  const memberIds = await resolveAudience(db, input);
  const connectedIds = memberIds.length
    ? (
        await db
          .select({ id: members.id })
          .from(signInMethods)
          .innerJoin(members, eq(members.accountId, signInMethods.userId))
          .where(
            and(
              inArray(members.id, memberIds),
              eq(signInMethods.providerId, CALENDAR_PROVIDER),
            ),
          )
      ).map((r) => r.id)
    : [];
  const { weekStart, timeZone } = await weekRange(db, input.weekStart);
  const cells = await countFree(db, connectedIds, weekStart, timeZone);
  return {
    ok: true,
    data: { members: memberIds.length, connected: connectedIds.length, cells },
  };
}

export async function countFree(
  db: Database,
  connectedIds: string[],
  weekStart: string,
  timeZone: string,
): Promise<Cell[]> {
  // Built from its parts: a date-time string is read in the server's own zone,
  // which on a UTC host puts midnight a day early in a zone west of UTC.
  const [year, month, dayOfMonth] = weekStart.split("-").map(Number);
  const base = new TZDate(year, month - 1, dayOfMonth, timeZone);
  const weekEnd = addDays(base, 7);
  const busy = connectedIds.length
    ? await db
        .select({
          memberId: memberBusyTimes.memberId,
          startsAt: memberBusyTimes.startsAt,
          endsAt: memberBusyTimes.endsAt,
        })
        .from(memberBusyTimes)
        .where(
          and(
            inArray(memberBusyTimes.memberId, connectedIds),
            lt(memberBusyTimes.startsAt, weekEnd),
            gt(memberBusyTimes.endsAt, base),
            // A calendar the member doesn't count as busy.
            notExists(
              db
                .select({ one: notBusyGoogleCalendars.calendarId })
                .from(notBusyGoogleCalendars)
                .where(
                  and(
                    eq(
                      notBusyGoogleCalendars.memberId,
                      memberBusyTimes.memberId,
                    ),
                    eq(
                      notBusyGoogleCalendars.calendarId,
                      memberBusyTimes.calendarId,
                    ),
                  ),
                ),
            ),
          ),
        )
    : [];

  const nowMs = now().getTime();
  const cells: Cell[] = [];
  for (let day = 0; day < 7; day++) {
    const d = addDays(base, day);
    for (let slot = 0; slot < SLOTS; slot++) {
      const start = new TZDate(
        d.getFullYear(),
        d.getMonth(),
        d.getDate(),
        FIRST_HOUR,
        slot * 30,
        timeZone,
      );
      const end = addMinutes(start, 30);
      if (end.getTime() <= nowMs) {
        cells.push({ start: new Date(start), free: null });
        continue;
      }
      const busyHere = new Set(
        busy
          .filter((b) => b.startsAt < end && b.endsAt > start)
          .map((b) => b.memberId),
      );
      cells.push({
        start: new Date(start),
        free: connectedIds.length - busyHere.size,
      });
    }
  }
  return cells;
}

/**
 * The busy event in the member's own Google Calendar, from the calendars they
 * show, that a chapter event overlaps and that isn't its own copy there; the
 * first by start. Read from Google as the page loads. Null when nothing
 * overlaps, when they haven't connected Google Calendar, or while
 * `calendar-reading` is off (Google isn't called then).
 */
export async function clashWith(
  db: Database,
  memberId: string,
  event: Pick<EventDetail, "id" | "starts" | "ends">,
  deps: MemberGoogleDeps = {},
): Promise<{
  title: string;
  starts: Date;
  ends: Date;
  allDay: boolean;
} | null> {
  if (!(await isOn(db, "calendar-reading", await loadAccess(db, memberId)))) {
    return null;
  }
  const own = await loadOwnEvents(
    db,
    memberId,
    { from: event.starts, to: event.ends },
    deps,
  );
  const clash =
    own.status === "ok"
      ? firstClash(own.busyEvents, event, memberId)
      : undefined;
  return clash
    ? {
        title: clash.title,
        starts: clash.start,
        ends: clash.end,
        allDay: clash.allDay,
      }
    : null;
}
