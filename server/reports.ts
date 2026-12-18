import {
  and,
  asc,
  desc,
  eq,
  exists,
  gte,
  inArray,
  isNotNull,
  lt,
} from "drizzle-orm";
import type {
  AttendanceMark,
  AttendanceReport,
  AttendanceRow,
} from "../lib/attendance.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterDayStart, formatChapterTime } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import {
  eventAttendanceDecisions,
  eventCredits,
  events,
  eventSignUps,
  requirements,
} from "./db/schema.ts";
import { loadMemberNames } from "./members/name.ts";
import { Forbidden } from "./actions/define.ts";
import { can, type Access } from "./permissions/check.ts";

export type AttendanceQuery = {
  /** The first and last day shown, "YYYY-MM-DD" in the chapter. */
  from: string;
  to: string;
  /** Only events whose main requirement this is. */
  requirementId?: string;
};

/** Every requirement, in the chapter's order, for the report's filter. */
export const listReportRequirements = (db: Database) =>
  db
    .select({ id: requirements.id, name: requirements.name })
    .from(requirements)
    .orderBy(asc(requirements.createdAt), asc(requirements.id));

/**
 * Members against the closed events that start between two days. Who attended
 * is decided at the close, so only events whose close is approved show (at
 * once, when the chapter asks for no second approval).
 */
export async function attendanceReport(
  db: Database,
  access: Access,
  { from, to, requirementId }: AttendanceQuery,
): Promise<AttendanceReport> {
  if (!can(access, "view-reports")) throw new Forbidden();
  const { timeZone } = await getChapterSettings(db);
  const shown = await db
    .select({ id: events.id, title: events.title, startsAt: events.startsAt })
    .from(events)
    .where(
      and(
        isNotNull(events.closeApprovedAt),
        gte(events.startsAt, chapterDayStart(from, timeZone)),
        lt(events.startsAt, chapterDayStart(to, timeZone, 1)),
        requirementId
          ? exists(
              db
                .select({ one: eventCredits.eventId })
                .from(eventCredits)
                .where(
                  and(
                    eq(eventCredits.eventId, events.id),
                    eq(eventCredits.kind, "attending"),
                    eq(eventCredits.position, 0),
                    eq(eventCredits.requirementId, requirementId),
                  ),
                ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(events.startsAt), desc(events.id));
  const report: AttendanceReport = {
    events: shown.map((e) => ({
      id: e.id,
      title: e.title,
      day: formatChapterTime(e.startsAt, timeZone, "yyyy-MM-dd"),
    })),
    rows: [],
  };
  if (!shown.length) return report;

  const eventIds = shown.map((e) => e.id);
  const signUps = await db
    .select()
    .from(eventSignUps)
    .where(inArray(eventSignUps.eventId, eventIds));
  const decisions = await db
    .select()
    .from(eventAttendanceDecisions)
    .where(inArray(eventAttendanceDecisions.eventId, eventIds));

  // Signed up and not cancelled counts as not attending until the close says
  // otherwise. Approved and excused stand whether or not they signed up.
  const marks = new Map<string, Record<string, AttendanceMark>>();
  const mark = (memberId: string, eventId: string, value: AttendanceMark) => {
    const own = marks.get(memberId) ?? {};
    own[eventId] = value;
    marks.set(memberId, own);
  };
  for (const s of signUps) {
    if (!s.cancelledAt) mark(s.memberId, s.eventId, "missed");
  }
  for (const d of decisions) {
    if (d.decision === "approved") mark(d.memberId, d.eventId, "attended");
    if (d.decision === "excused") mark(d.memberId, d.eventId, "excused");
  }

  const names = await loadMemberNames(db, [...marks.keys()]);
  report.rows = [...marks]
    .flatMap(([memberId, own]): AttendanceRow[] => {
      const who = names.get(memberId);
      if (!who) return [];
      const values = Object.values(own);
      const attended = values.filter((v) => v === "attended").length;
      return [
        {
          memberId,
          name: who.name,
          initials: who.initials,
          marks: own,
          attended,
          expected: attended + values.filter((v) => v === "missed").length,
        },
      ];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return report;
}
