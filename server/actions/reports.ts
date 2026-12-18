import { eq } from "drizzle-orm";
import { z } from "zod";
import {
  attendanceTotals,
  MARK_WORDS,
  outOf,
  slugOf,
} from "../../lib/attendance.ts";
import { attendedWords } from "../../lib/attended-words.ts";
import { formatDuration } from "../../lib/duration.ts";
import { moneyText } from "../../lib/money.ts";
import { filterProgress, PROGRESS_SHOWS } from "../../lib/report-filters.ts";
import { shortDate } from "../../lib/term-dates.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import { toCsv } from "../csv.ts";
import { terms } from "../db/schema.ts";
import { termSlug } from "../dues.ts";
import { loadMemberDetails } from "../members/details.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { profileViewer } from "../profile-fields.ts";
import {
  progressReport,
  type ProgressReportRequirement,
  type Standing,
} from "../progress.ts";
import {
  attendanceReport,
  copyContacts,
  listReportRequirements,
} from "../reports.ts";
import { owesFilters } from "./dues.ts";
import {
  type Action,
  defineAction,
  defineRead,
  Forbidden,
  NotFound,
} from "./define.ts";

/**
 * The Member details report: every member with the fields the signed-in
 * member may see. Reading it is for those who open Reports.
 */
export const viewMemberDetails = defineRead({
  input: z.object({}),
  permission: "view-reports",
  feature: "reports",
  run: async ({ db, actor }) =>
    loadMemberDetails(
      db,
      await profileViewer(db, await loadAccess(db, actor.memberId)),
    ),
});

/**
 * The report as a CSV file. Downloading is its own permission on top of
 * seeing the report, and every download is in the audit log (without the
 * details it holds).
 */
export const downloadMemberDetails = defineAction({
  name: "reports.download-member-details",
  input: z.object({}),
  permission: "download-csvs",
  feature: "reports",
  run: async ({ tx, actor }) => {
    const access = await loadAccess(tx, actor.memberId);
    if (!can(access, "view-reports")) throw new Forbidden();
    const [details, { timeZone }] = await Promise.all([
      loadMemberDetails(tx, await profileViewer(tx, access)),
      getChapterSettings(tx),
    ]);
    return {
      fileName: `members-${chapterToday(timeZone)}.csv`,
      csv: toCsv([details.columns, ...details.rows.map((r) => r.cells)]),
    };
  },
  audit: () => ({
    summary: "Downloaded the member details report",
    recordType: "report",
    recordId: "member-details",
    recordName: "Member details",
  }),
});

const progressFilters = z.object({
  search: z.string().max(200).optional(),
  show: z.enum(PROGRESS_SHOWS).optional(),
  accountTypeId: z.uuid().optional(),
});

/**
 * Member progress: every member who owes a requirement this term, where they
 * stand on each. What a member still owes is in it only for someone who
 * manages dues and fees.
 */
export const viewProgressReport = defineRead({
  input: z.object({ termId: z.uuid() }),
  permission: "view-reports",
  feature: "reports",
  run: async ({ db, actor, input }) =>
    progressReport(db, await loadAccess(db, actor.memberId), input.termId),
});

const STATUS_WORDS = {
  behind: "Behind",
  "cant-meet": "Can't meet",
  "on-pace": "On pace",
  met: "Met",
};

/**
 * A requirement's cell: "9h of 20h, Behind", "2 of 12 attended, On pace"; a
 * counter is its count alone.
 */
function progressCell(
  r: ProgressReportRequirement,
  s: Standing | undefined,
): string {
  if (!s) return "";
  const figure = (n: number) =>
    r.kind === "hours" ? formatDuration(n) : String(n);
  if (s.status === "counter" || s.target === null) return figure(s.term);
  const words = s.attendance
    ? attendedWords(s)
    : `${figure(s.term)} of ${figure(s.target)}`;
  return `${words}, ${STATUS_WORDS[s.status]}`;
}

/**
 * Member progress as a CSV file: the members the screen shows, with its search
 * and filters applied. Downloading is its own permission on top of seeing the
 * report, and every download is in the audit log (without what it holds).
 */
export const downloadProgress = defineAction({
  name: "reports.download-progress",
  input: z.object({
    termId: z.uuid(),
    filters: progressFilters.optional(),
  }),
  permission: "download-csvs",
  feature: "reports",
  run: async ({ tx, actor, input }) => {
    const access = await loadAccess(tx, actor.memberId);
    if (!can(access, "view-reports")) throw new Forbidden();
    const [term] = await tx
      .select({ name: terms.name })
      .from(terms)
      .where(eq(terms.id, input.termId));
    if (!term) throw new NotFound("That term");
    const report = await progressReport(tx, access, input.termId);
    const showOwes = can(access, "manage-dues-and-fees");
    return {
      fileName: `member-progress-${termSlug(term.name)}.csv`,
      csv: toCsv([
        [
          "Member",
          "Behind on",
          ...report.requirements.map((r) => r.name),
          ...(showOwes ? ["Owes"] : []),
          "Account type",
        ],
        ...filterProgress(report.members, input.filters).map((m) => [
          m.name,
          String(m.behindOn),
          ...report.requirements.map((r) =>
            progressCell(r, m.progress[r.requirementId]),
          ),
          ...(showOwes ? [moneyText(m.owedCents ?? 0)] : []),
          m.accountType ?? "",
        ]),
      ]),
    };
  },
  audit: () => ({
    summary: "Downloaded the member progress report",
    recordType: "report",
    recordId: "member-progress",
    recordName: "Member progress",
  }),
});

const copyInput = {
  termId: z.uuid(),
  field: z.enum(["email", "phone"]),
};

const copyProgressContacts = defineRead({
  input: z.object({
    ...copyInput,
    list: z.enum(["member-progress", "whos-behind"]),
    filters: progressFilters.optional(),
  }),
  permission: "view-reports",
  feature: "reports",
  run: async ({ db, actor, input }) =>
    copyContacts(db, await loadAccess(db, actor.memberId), input),
});

const copyOwesContacts = defineRead({
  input: z.object({
    termId: z.uuid(),
    list: z.literal("who-owes"),
    // Who owes what has emails only.
    field: z.literal("email"),
    filters: owesFilters.optional(),
  }),
  permission: "manage-dues-and-fees",
  feature: "dues",
  run: async ({ db, actor, input }) =>
    copyContacts(db, await loadAccess(db, actor.memberId), input),
});

/**
 * Copy emails and Copy phones: the contact details of every member a report
 * list shows (search and filters applied, not a page) that the signed-in
 * member may see. Member progress and Who's behind are for those who open
 * Reports; Who owes what is for those who manage dues and fees.
 */
export const copyMemberContacts: Action<string[]> = (db, actor, raw) =>
  (raw as { list?: unknown } | null)?.list === "who-owes"
    ? copyOwesContacts(db, actor, raw)
    : copyProgressContacts(db, actor, raw);

const attendanceInput = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    requirementId: z.uuid().optional(),
  })
  .refine((v) => v.to >= v.from, {
    path: ["to"],
    message: "Choose a To date on or after the From date.",
  });

/** Members against closed events, for those who open Reports. */
export const viewAttendance = defineRead({
  input: attendanceInput,
  permission: "view-reports",
  feature: "reports",
  run: async ({ db, actor, input }) =>
    attendanceReport(db, await loadAccess(db, actor.memberId), input),
});

/** The attendance report as a CSV file of what the screen shows. */
export const downloadAttendance = defineAction({
  name: "reports.download-attendance",
  input: attendanceInput,
  permission: "download-csvs",
  feature: "reports",
  run: async ({ tx, actor, input }) => {
    const report = await attendanceReport(
      tx,
      await loadAccess(tx, actor.memberId),
      input,
    );
    const requirement = input.requirementId
      ? (await listReportRequirements(tx)).find(
          (r) => r.id === input.requirementId,
        )
      : undefined;
    const totals = attendanceTotals(report);
    const slug = requirement && slugOf(requirement.name);
    return {
      fileName: `attendance-${slug ? `${slug}-` : ""}${input.from}-to-${input.to}.csv`,
      csv: toCsv([
        [
          "Member",
          "Attended",
          ...report.events.map((e) => `${e.title}, ${shortDate(e.day)}`),
        ],
        ...report.rows.map((row) => [
          row.name,
          outOf(row.attended, row.expected),
          ...report.events.map((e) => {
            const mark = row.marks[e.id];
            return mark ? MARK_WORDS[mark] : "";
          }),
        ]),
        ["Total", totals.all, ...totals.events],
      ]),
    };
  },
  audit: () => ({
    summary: "Downloaded the attendance across events report",
    recordType: "report",
    recordId: "attendance",
    recordName: "Attendance across events",
  }),
});
