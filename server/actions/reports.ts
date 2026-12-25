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
import {
  CONDITION_KEYS,
  SUBJECTS,
  type Definition,
} from "../../lib/report-builder.ts";
import { filterProgress, PROGRESS_SHOWS } from "../../lib/report-filters.ts";
import { shortDate } from "../../lib/term-dates.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import { toCsv } from "../csv.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { savedReports, terms } from "../db/schema.ts";
import { termSlug } from "../dues.ts";
import { loadMemberDetails } from "../members/details.ts";
import {
  loadProfilesToFix,
  profilesToFixRows,
  seesProfilesToFix,
} from "../missing-fields.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { profileViewer } from "../profile-fields.ts";
import {
  progressReport,
  type ProgressReportRequirement,
  type Standing,
} from "../progress.ts";
import {
  listSavedReports,
  refuseHidden,
  reportData,
  runReport,
  seesMoney,
} from "../report-builder.ts";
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
  InvalidInput,
  NotFound,
} from "./define.ts";
import { allIn } from "../in-turn.ts";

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
    const [details, { timeZone }] = await allIn(tx, [
      async () => loadMemberDetails(tx, await profileViewer(tx, access)),
      async () => getChapterSettings(tx),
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

/**
 * Whose profile is missing a field the chapter asks for, and whose email
 * bounces: for those who open Reports and may fix the details.
 */
export const viewProfilesToFix = defineRead({
  input: z.object({}),
  permission: "view-reports",
  feature: "reports",
  run: async ({ db, actor }) => {
    const access = await loadAccess(db, actor.memberId);
    if (!seesProfilesToFix(access)) throw new Forbidden();
    return loadProfilesToFix(db, access);
  },
});

/** Both lists in one CSV file, on top of seeing them. */
export const downloadProfilesToFix = defineAction({
  name: "reports.download-profiles",
  input: z.object({}),
  permission: "download-csvs",
  feature: "reports",
  run: async ({ tx, actor }) => {
    const access = await loadAccess(tx, actor.memberId);
    if (!seesProfilesToFix(access)) throw new Forbidden();
    const { timeZone } = await getChapterSettings(tx);
    return {
      fileName: `profiles-to-fix-${chapterToday(timeZone)}.csv`,
      csv: toCsv(await profilesToFixRows(tx, access)),
    };
  },
  audit: () => ({
    summary: "Downloaded the profiles to fix",
    recordType: "report",
    recordId: "profiles-to-fix",
    recordName: "Profiles to fix",
  }),
});

const progressFilters = z.object({
  search: z
    .string()
    .max(200, "Use 200 characters or fewer in the search.")
    .optional(),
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
  "not-started": "Not started",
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

// The report builder: a report an officer puts together, saves and downloads.

const definitionShape = {
  subject: z.enum(SUBJECTS),
  term: z.union([z.enum(["current", "all"]), z.uuid()]),
  columns: z
    .array(z.string().max(64))
    // Placeholder copy, not yet worded by the designer.
    .min(1, "Choose at least one column.")
    .max(100),
  filters: z.object({
    rows: z
      .array(
        z.object({
          column: z.string().max(64),
          condition: z.enum(CONDITION_KEYS),
          value: z
            .string()
            .max(200, "Use 200 characters or fewer in a filter."),
        }),
      )
      .max(20),
  }),
  view: z.enum(["table", "bar", "line"]),
  chart: z
    .object({
      shows: z.string().max(64),
      forEach: z.string().max(64),
      by: z.enum(["week", "month"]).optional(),
    })
    .optional(),
};

const reportName = z
  .string()
  .trim()
  .min(1, "Enter a name for the report.")
  // Placeholder copy, not yet worded by the designer.
  .max(100, "Use 100 characters or fewer.");

/** Everything the viewer may see of one kind of thing in one term. */
export const viewReportData = defineRead({
  input: z.object({
    subject: definitionShape.subject,
    term: definitionShape.term,
  }),
  permission: "view-reports",
  feature: "report-builder",
  run: async ({ db, actor, input }) =>
    reportData(
      db,
      await loadAccess(db, actor.memberId),
      input.subject,
      input.term,
    ),
});

/**
 * A saved report the actor may change: their own, or for an admin any shared
 * one. Someone else's private report doesn't exist for anybody but its saver.
 */
async function changeable(tx: Database, memberId: string, reportId: string) {
  const access = await loadAccess(tx, memberId);
  const [report] = await tx
    .select()
    .from(savedReports)
    .where(eq(savedReports.id, reportId))
    .for("update");
  const mine = report?.memberId === memberId;
  if (!report || (!mine && !report.shared)) {
    throw new NotFound("That report");
  }
  const hiddenMoney =
    report.subject === "money" && !(await seesMoney(tx, access));
  if ((!mine && !access.isAdmin) || hiddenMoney) throw new Forbidden();
  return { report, mine };
}

const reportEntry = (summary: string, r: { id: string; name: string }) => ({
  summary,
  recordType: "report",
  recordId: r.id,
  recordName: r.name,
});

/**
 * Saves a new report as the actor's, or changes a saved one. Only its saver
 * decides who it's shared with.
 */
export const saveReport = defineAction({
  name: "reports.save",
  input: z.object({
    id: z.uuid().optional(),
    name: reportName,
    shared: z.boolean(),
    ...definitionShape,
  }),
  permission: "view-reports",
  feature: "report-builder",
  run: async ({ tx, actor, input }) => {
    const { id, ...values } = input;
    const found = id ? await changeable(tx, actor.memberId, id) : null;
    const access = await loadAccess(tx, actor.memberId);
    refuseHidden(
      values,
      await reportData(tx, access, values.subject, values.term),
    );
    if (!found) {
      const [made] = await tx
        .insert(savedReports)
        .values({ ...values, memberId: actor.memberId })
        .returning({ id: savedReports.id });
      return { id: made!.id, name: values.name };
    }
    await tx
      .update(savedReports)
      .set({
        ...values,
        // An omitted chart would keep the old one.
        chart: values.chart ?? null,
        shared: found.mine ? values.shared : found.report.shared,
        updatedAt: now(),
      })
      .where(eq(savedReports.id, found.report.id));
    return { id: found.report.id, name: values.name };
  },
  audit: (input, report) =>
    reportEntry(input.id ? "Changed a report" : "Saved a report", report),
});

export const renameReport = defineAction({
  name: "reports.rename",
  input: z.object({ reportId: z.uuid(), name: reportName }),
  permission: "view-reports",
  feature: "report-builder",
  run: async ({ tx, actor, input }) => {
    const { report } = await changeable(tx, actor.memberId, input.reportId);
    await tx
      .update(savedReports)
      .set({ name: input.name, updatedAt: now() })
      .where(eq(savedReports.id, report.id));
    return { id: report.id, name: input.name };
  },
  audit: (_input, report) => reportEntry("Renamed a report", report),
});

export const deleteReport = defineAction({
  name: "reports.delete",
  input: z.object({ reportId: z.uuid() }),
  permission: "view-reports",
  feature: "report-builder",
  run: async ({ tx, actor, input }) => {
    const { report } = await changeable(tx, actor.memberId, input.reportId);
    await tx.delete(savedReports).where(eq(savedReports.id, report.id));
    return { id: report.id, name: report.name };
  },
  audit: (_input, report) => reportEntry("Deleted a report", report),
});

/**
 * A built report as a CSV file, saved or not. A column that stays on screen
 * isn't in it.
 */
export const downloadCustomReport = defineAction({
  name: "reports.download-custom",
  input: z.object({
    reportId: z.uuid().optional(),
    definition: z.object(definitionShape),
  }),
  permission: "download-csvs",
  feature: "report-builder",
  run: async ({ tx, actor, input }) => {
    const definition: Definition = input.definition;
    const access = await loadAccess(tx, actor.memberId);
    const report = await runReport(tx, access, definition);
    const columns = report.columns.filter((c) => !c.screenOnly);
    if (columns.length === 0) {
      throw new InvalidInput(
        "columns",
        "Nothing in this report can go in a CSV. Add another column.",
      );
    }
    const { timeZone } = await getChapterSettings(tx);
    // Only a report the actor may open lends the file's entry its name.
    const [saved] = input.reportId
      ? await listSavedReports(tx, access, input.reportId)
      : [];
    return {
      fileName: `${definition.subject}-${chapterToday(timeZone)}.csv`,
      csv: toCsv([
        columns.map((c) => c.label),
        ...report.rows.map((row) =>
          columns.map((c) => row.cells[c.key]?.text ?? ""),
        ),
      ]),
      saved: saved && { id: saved.id, name: saved.name },
    };
  },
  audit: (_input, result) => ({
    summary: "Downloaded a custom report",
    recordType: "report",
    recordId: result.saved?.id ?? "custom",
    recordName: result.saved?.name ?? "Custom report",
  }),
});
