import { formatPhone } from "../lib/phone.ts";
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
import {
  filterOwes,
  filterProgress,
  type OwesFilters,
  type ProgressFilters,
} from "../lib/report-filters.ts";
import { Forbidden } from "./actions/define.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterDayStart, formatChapterTime } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import {
  eventAttendanceDecisions,
  eventCredits,
  events,
  eventSignUps,
  members,
  profileAnswers,
  requirements,
} from "./db/schema.ts";
import { loadWhoOwes } from "./who-owes.ts";
import { deletedAmong, loadMemberNames } from "./members/name.ts";
import { loadPhotoUrls } from "./members/photos.ts";
import { type Access, can } from "./permissions/check.ts";
import {
  canSee,
  listProfileFields,
  profileViewer,
  type Visibility,
} from "./profile-fields.ts";
import { progressReport } from "./progress.ts";
import { allIn, mapIn } from "./in-turn.ts";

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

  const [names, deleted, photos] = await allIn(db, [
    async () => loadMemberNames(db, [...marks.keys()]),
    async () => deletedAmong(db, [...marks.keys()]),
    async () => loadPhotoUrls(db, [...marks.keys()], "small"),
  ]);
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
          photoUrl: photos.get(memberId) ?? null,
          hasProfile: !deleted.has(memberId),
          marks: own,
          attended,
          expected: attended + values.filter((v) => v === "missed").length,
        },
      ];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return report;
}

// Copy emails and Copy phones on the report lists: the contact details of
// every member a list shows, not a page of it.

export type ContactField = "email" | "phone";

export type ContactRequest = { termId: string; field: ContactField } & (
  | { list: "member-progress" | "whos-behind"; filters?: ProgressFilters }
  | { list: "who-owes"; filters?: OwesFilters }
);

/** The members a list shows for the term, in its order, with the filters applied. */
async function listedMembers(
  db: Database,
  access: Access,
  request: ContactRequest,
): Promise<string[]> {
  if (request.list === "who-owes") {
    const { rows } = await loadWhoOwes(db, access, request.termId);
    return filterOwes(rows, request.filters ?? {}).map((r) => r.memberId);
  }
  const { members: rows } = await progressReport(db, access, request.termId);
  return filterProgress(rows, {
    ...request.filters,
    // Who's behind is the members behind on something, whatever "Show" says.
    ...(request.list === "whos-behind" && { show: "behind" as const }),
  }).map((r) => r.memberId);
}

/**
 * Who of these members the viewer may see a contact field for (the profile
 * field's own visibility, a member's choice where the chapter lets them
 * choose, and Manage the roster seeing every one); null when it is nobody but
 * themself. Like the Member details report: the viewer's own answer alone
 * doesn't make a private field something they can copy.
 */
async function contactVisibility(
  db: Database,
  access: Access,
  key: ContactField,
  ids: readonly string[],
): Promise<((memberId: string) => boolean) | null> {
  const [fields, viewer] = await allIn(db, [
    async () => listProfileFields(db),
    async () => profileViewer(db, access),
  ]);
  const field = fields.find((f) => f.key === key);
  if (!field) return null;
  const answers = await db
    .select({
      memberId: profileAnswers.memberId,
      visibility: profileAnswers.visibility,
    })
    .from(profileAnswers)
    .where(eq(profileAnswers.fieldId, field.id));
  const choice = new Map(answers.map((a) => [a.memberId, a.visibility]));
  const mayCopy = (memberId: string) =>
    canSee(
      field,
      (choice.get(memberId) ?? null) as Visibility | null,
      memberId,
      viewer,
    );
  const offered =
    canSee(field, null, "", viewer) ||
    ids.some((id) => id !== viewer.memberId && mayCopy(id));
  return offered ? mayCopy : null;
}

/** The contact fields the viewer may copy for these members: one button each. */
export async function copyableFields(
  db: Database,
  access: Access,
  ids: readonly string[],
  fields: readonly ContactField[],
): Promise<ContactField[]> {
  const offered = await mapIn(db, fields, (f) =>
    contactVisibility(db, access, f, ids),
  );
  return fields.filter((_, i) => offered[i]);
}

/**
 * The emails or phone numbers of every member a list shows that the viewer
 * may see. A member with no value is left out, and a field the viewer may see
 * for no one but themself gives nothing. Checks no permission and no feature
 * switch.
 */
export async function copyContacts(
  db: Database,
  access: Access,
  request: ContactRequest,
): Promise<string[]> {
  const ids = await listedMembers(db, access, request);
  if (ids.length === 0) return [];
  const [mayCopy, people] = await allIn(db, [
    async () => contactVisibility(db, access, request.field, ids),
    async () =>
      db
        .select({ id: members.id, email: members.email, phone: members.phone })
        .from(members)
        .where(inArray(members.id, ids)),
  ]);
  if (!mayCopy) return [];
  const valueOf = new Map(
    people.map((p) => [
      p.id,
      request.field === "phone" ? formatPhone(p.phone) : p.email,
    ]),
  );
  return ids.flatMap((id) => {
    const value = valueOf.get(id)?.trim();
    return value && mayCopy(id) ? [value] : [];
  });
}
