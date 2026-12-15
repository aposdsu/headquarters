import { TZDate } from "@date-fns/tz";
import { addDays, addMinutes, format } from "date-fns";
import {
  and,
  asc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  notExists,
} from "drizzle-orm";
import { z } from "zod";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import type { ActionResult, Actor } from "./actions/define.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  groups,
  hiddenGoogleCalendars,
  memberAccountTypes,
  memberBusyTimes,
  members,
  positionHolders,
  positions,
  signInMethods,
  terms,
} from "./db/schema.ts";
import { BUSY_WEEKS } from "./google/busy-times.ts";
import { CALENDAR_PROVIDER } from "./google/member-calendar.ts";
import { isOn } from "./features/check.ts";
import { can, loadAccess } from "./permissions/check.ts";

// The free-time heat map: for each half hour of
// a week, how many of the chosen people are free, from those who connected a
// Google Calendar. Counts only: nothing here returns a member or an event.

/** The 32 half hours the map shows, 7:00 AM to 11:00 PM. */
export const SLOTS = 32;
const FIRST_HOUR = 7;

export type Audience = {
  accountTypeIds: string[];
  groupIds: string[];
  positionIds: string[];
};

export type Choices = {
  accountTypes: { id: string; name: string }[];
  groups: { id: string; name: string }[];
  positions: { id: string; name: string; groupName: string }[];
};

/** What an officer can choose from. */
export async function loadChoices(db: Database): Promise<Choices> {
  const [types, allGroups, allPositions] = await Promise.all([
    db
      .select({ id: accountTypes.id, name: accountTypes.name })
      .from(accountTypes)
      .orderBy(asc(accountTypes.name)),
    db
      .select({ id: groups.id, name: groups.name })
      .from(groups)
      .where(isNull(groups.deletedAt))
      .orderBy(asc(groups.name)),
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
  ]);
  return { accountTypes: types, groups: allGroups, positions: allPositions };
}

/**
 * The members the choices reach today: those with a chosen account type,
 * those holding any position in a chosen group, and those holding a chosen
 * position, each as of the term that includes today (like the permission
 * check). A member reached more than one way counts once.
 */
export async function resolveAudience(
  db: Database,
  audience: Audience,
): Promise<string[]> {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const termToday = and(lte(terms.startsOn, today), gte(terms.endsOn, today));
  const found = new Set<string>();
  if (audience.accountTypeIds.length) {
    const rows = await db
      .select({ id: memberAccountTypes.memberId })
      .from(memberAccountTypes)
      .innerJoin(terms, eq(terms.id, memberAccountTypes.termId))
      .where(
        and(
          termToday,
          inArray(memberAccountTypes.accountTypeId, audience.accountTypeIds),
        ),
      );
    for (const r of rows) found.add(r.id);
  }
  if (audience.groupIds.length || audience.positionIds.length) {
    const rows = await db
      .select({
        id: positionHolders.memberId,
        positionId: positionHolders.positionId,
        groupId: positions.groupId,
      })
      .from(positionHolders)
      .innerJoin(positions, eq(positions.id, positionHolders.positionId))
      .innerJoin(terms, eq(terms.id, positionHolders.termId))
      .where(and(termToday, isNull(positions.deletedAt)));
    for (const r of rows) {
      if (
        audience.groupIds.includes(r.groupId) ||
        audience.positionIds.includes(r.positionId)
      ) {
        found.add(r.id);
      }
    }
  }
  return [...found];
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
 * How many of the chosen people are free in each half hour of a week, from
 * those who connected Google Calendar. Reads only what HQ
 * kept, never Google, and returns counts: no member and no event. Needs
 * "create events" and the `calendar-reading` switch. A connected member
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
  if (!can(access, "create-events")) return { ok: false, error: "forbidden" };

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

async function countFree(
  db: Database,
  connectedIds: string[],
  weekStart: string,
  timeZone: string,
): Promise<Cell[]> {
  const base = new TZDate(`${weekStart}T00:00:00`, timeZone);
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
            // A calendar the member hid doesn't count.
            notExists(
              db
                .select({ one: hiddenGoogleCalendars.calendarId })
                .from(hiddenGoogleCalendars)
                .where(
                  and(
                    eq(
                      hiddenGoogleCalendars.memberId,
                      memberBusyTimes.memberId,
                    ),
                    eq(
                      hiddenGoogleCalendars.calendarId,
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

/** The heat step for a cell: 0 nobody free, 4 at least 75% free. */
export function heatStep(free: number, connected: number): 0 | 1 | 2 | 3 | 4 {
  if (free <= 0 || connected <= 0) return 0;
  const share = free / connected;
  if (share < 0.25) return 1;
  if (share < 0.5) return 2;
  if (share < 0.75) return 3;
  return 4;
}
