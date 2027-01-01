// The report builder's data: what each kind of report holds for one viewer,
// and the saved reports they may open. A column the viewer may not see is
// never read into the result, so it can't reach their browser or their file.

import { and, asc, desc, eq, gte, isNull, lt, ne, or, sql } from "drizzle-orm";
import { MARK_WORDS } from "../lib/attendance.ts";
import { formatDuration } from "../lib/duration.ts";
import { money } from "../lib/money.ts";
import {
  filterRows,
  type ColumnType,
  type Definition,
  type ReportColumn,
  type ReportData,
  type ReportRow,
  type Subject,
} from "../lib/report-builder.ts";
import { shortDate } from "../lib/term-dates.ts";
import { Forbidden, NotFound } from "./actions/define.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterDayStart, formatChapterTime } from "./chapter-time.ts";
import { countedWindow, tallies } from "./attendance.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  credits,
  eventAttendanceDecisions,
  events,
  memberDues,
  members,
  requirements,
  requirementTerms,
  savedReports,
  terms,
} from "./db/schema.ts";
import { loadOwesTable, storeOrdersOwed, withStoreOrders } from "./dues.ts";
import { countsTowardProgress } from "./events.ts";
import { isOn } from "./features/check.ts";
import { loadMemberDetails } from "./members/details.ts";
import {
  FORMER_MEMBER,
  loadMemberNames,
  memberName,
  memberNameColumns,
} from "./members/name.ts";
import { type Access, can } from "./permissions/check.ts";
import type { Permission } from "./permissions/list.ts";
import { profileViewer } from "./profile-fields.ts";
import { attendanceReport } from "./reports.ts";
import { termForToday } from "./terms.ts";
import { allIn } from "./in-turn.ts";

type ColumnSpec = ReportColumn & { permission?: Permission };

const column = (
  key: string,
  label: string,
  type: ColumnType = "text",
  permission?: Permission,
): ColumnSpec => ({ key, label, type, permission });

/**
 * Each kind of report's columns, and the permission a column needs on top of
 * seeing reports. A members report also has the chapter's profile fields,
 * each behind its own visibility.
 */
export const REPORT_COLUMNS: Record<Subject, ColumnSpec[]> = {
  members: [
    column("name", "Name"),
    column("account-type", "Account type"),
    column("positions", "Positions"),
  ],
  credit: [
    column("member", "Member"),
    column("requirement", "Requirement"),
    column("hours", "Hours", "number"),
    // Apart from hours, so a total never adds up two different units.
    column("count", "Count", "number"),
  ],
  events: [
    column("event", "Event"),
    column("date", "Date", "date"),
    column("attended", "Attended", "number"),
  ],
  attendance: [
    column("member", "Member"),
    column("event", "Event"),
    column("date", "Date", "date"),
    column("mark", "Attendance"),
  ],
  money: [
    column("member", "Member"),
    column("owes", "Balance due", "number", "manage-dues-and-fees"),
    column("next-due", "Next due", "date", "manage-dues-and-fees"),
    column("dues", "Dues", "number", "manage-dues-and-fees"),
    column("fees", "Fees", "number", "manage-dues-and-fees"),
    {
      ...column(
        "dues-change-note",
        "Dues change note",
        "text",
        "manage-dues-and-fees",
      ),
      screenOnly: true,
    },
  ],
};

/** Whether the viewer may report on money at all. */
export const seesMoney = async (db: Database, access: Access) =>
  can(access, "manage-dues-and-fees") && (await isOn(db, "dues", access));

type Period = {
  /** The term's id; null for all terms. */
  termId: string | null;
  from: string;
  to: string;
};

async function period(db: Database, term: string): Promise<Period | null> {
  if (term === "all") {
    return { termId: null, from: "1970-01-01", to: "9999-01-01" };
  }
  const id = term === "current" ? (await termForToday(db))?.id : term;
  if (!id) return null;
  const [found] = await db
    .select({ from: terms.startsOn, to: terms.endsOn })
    .from(terms)
    .where(eq(terms.id, id));
  if (!found) throw new NotFound("That term");
  return { termId: id, ...found };
}

const text = (value: string, href?: string) => ({
  text: value,
  sort: value ? value.toLocaleLowerCase() : null,
  href,
});
const number = (value: number, shown = String(value)) => ({
  text: shown,
  sort: value,
});
const day = (iso: string) => ({ text: shortDate(iso), sort: iso });
const blank = { text: "", sort: null };
/** A member, linked to their profile unless their account was deleted. */
const person = (id: string, name: string, hasProfile: boolean) =>
  text(name, hasProfile ? `/members/${id}` : undefined);

const SHORT_LABELS: Record<string, string> = {
  email: "Email",
  phone: "Phone",
};

async function memberRows(db: Database, access: Access): Promise<ReportData> {
  const details = await loadMemberDetails(db, await profileViewer(db, access));
  return {
    columns: details.columns.map((label, i) => ({
      key: details.keys[i]!,
      // Short, as the officer table names them.
      label: SHORT_LABELS[details.keys[i]!] ?? label,
      type: "text",
    })),
    rows: details.rows.map((r) => ({
      id: r.memberId,
      cells: Object.fromEntries(
        r.cells.map((value, i) => [
          details.keys[i]!,
          details.keys[i] === "name"
            ? person(r.memberId, value, true)
            : text(value),
        ]),
      ),
    })),
  };
}

/**
 * Events each member attended toward each percentage requirement: in each
 * term, from the day its requirements start, as their progress counts them.
 */
async function attendedCounts(db: Database, { termId }: Period) {
  const [set, everyone, { timeZone }] = await allIn(db, [
    async () =>
      db
        .select({
          requirementId: requirements.id,
          requirement: requirements.name,
          termId: terms.id,
          endsOn: terms.endsOn,
          requirementsStartOn: terms.requirementsStartOn,
        })
        .from(requirementTerms)
        .innerJoin(
          requirements,
          eq(requirements.id, requirementTerms.requirementId),
        )
        .innerJoin(terms, eq(terms.id, requirementTerms.termId))
        .where(
          and(
            eq(requirements.kind, "percentage"),
            termId ? eq(terms.id, termId) : undefined,
          ),
        )
        .orderBy(asc(requirements.createdAt), asc(requirements.id)),
    async () =>
      db
        .select({ id: members.id })
        .from(members)
        .where(isNull(members.removedAt)),
    async () => getChapterSettings(db),
  ]);
  const ids = everyone.map((m) => m.id);
  const sums = new Map<
    string,
    { memberId: string; requirementId: string; requirement: string; n: number }
  >();
  const windows = new Map(
    set.map((t) => [t.termId, countedWindow({ ...t, id: t.termId }, timeZone)]),
  );
  const tallyOf = await tallies(
    db,
    [...new Set(set.map((t) => t.requirementId))],
    [...windows.values()].filter((w) => w !== null),
    ids,
  );
  for (const t of set) {
    for (const [memberId, tally] of tallyOf(t.requirementId, t.termId)) {
      if (!tally.attended) continue;
      const key = `${memberId}:${t.requirementId}`;
      sums.set(key, {
        memberId,
        requirementId: t.requirementId,
        requirement: t.requirement,
        n: (sums.get(key)?.n ?? 0) + tally.attended,
      });
    }
  }
  return [...sums.values()];
}

/**
 * What each member has toward each requirement: hours of credit, or a count of
 * credits or of events attended.
 */
async function creditRows(db: Database, period: Period) {
  const { termId } = period;
  const [given, attended] = await allIn(db, [
    async () =>
      db
        .select({
          memberId: credits.memberId,
          requirementId: requirements.id,
          requirement: requirements.name,
          kind: requirements.kind,
          n: sql<number>`sum(${credits.amount})::int`,
        })
        .from(credits)
        .innerJoin(requirements, eq(requirements.id, credits.requirementId))
        .innerJoin(members, eq(members.id, credits.memberId))
        .where(
          and(
            ne(requirements.kind, "percentage"),
            isNull(members.removedAt),
            termId ? eq(credits.termId, termId) : undefined,
          ),
        )
        .groupBy(
          credits.memberId,
          requirements.id,
          requirements.name,
          requirements.kind,
          requirements.createdAt,
        )
        .orderBy(asc(requirements.createdAt), asc(requirements.id)),
    async () => attendedCounts(db, period),
  ]);
  const sums = [
    ...given,
    ...attended.map((a) => ({ ...a, kind: "percentage" })),
  ];
  const names = await loadMemberNames(db, [
    ...new Set(sums.map((s) => s.memberId)),
  ]);
  return sums
    .map((s): ReportRow => {
      const name = names.get(s.memberId)?.name ?? "";
      const hours = s.kind === "hours";
      return {
        id: `${s.memberId}:${s.requirementId}`,
        cells: {
          member: person(s.memberId, name, true),
          requirement: text(s.requirement),
          hours: hours ? number(s.n, formatDuration(s.n)) : blank,
          count: hours ? blank : number(s.n),
        },
      };
    })
    .sort((a, b) => a.cells.member!.text.localeCompare(b.cells.member!.text));
}

/** Events in the term that weren't cancelled, newest first. */
async function eventRows(db: Database, { from, to }: Period) {
  const { timeZone } = await getChapterSettings(db);
  const rows = await db
    .select({
      id: events.id,
      title: events.title,
      startsAt: events.startsAt,
      attended: sql<number>`count(${eventAttendanceDecisions.memberId})::int`,
    })
    .from(events)
    .leftJoin(
      eventAttendanceDecisions,
      and(
        eq(eventAttendanceDecisions.eventId, events.id),
        eq(eventAttendanceDecisions.decision, "approved"),
      ),
    )
    .where(
      and(
        countsTowardProgress,
        gte(events.startsAt, chapterDayStart(from, timeZone)),
        lt(events.startsAt, chapterDayStart(to, timeZone, 1)),
      ),
    )
    .groupBy(events.id)
    .orderBy(desc(events.startsAt), desc(events.id));
  return rows.map((e): ReportRow => ({
    id: e.id,
    cells: {
      event: text(e.title, `/events/${e.id}`),
      date: day(formatChapterTime(e.startsAt, timeZone, "yyyy-MM-dd")),
      attended: number(e.attended),
    },
  }));
}

/** One row per member and closed event, marked as the attendance report does. */
async function attendanceRows(db: Database, access: Access, p: Period) {
  const report = await attendanceReport(db, access, p);
  return report.rows.flatMap((member) =>
    report.events.flatMap((e): ReportRow[] => {
      const mark = member.marks[e.id];
      if (!mark) return [];
      return [
        {
          id: `${member.memberId}:${e.id}`,
          cells: {
            member: person(member.memberId, member.name, member.hasProfile),
            event: text(e.title, `/events/${e.id}`),
            date: day(e.day),
            mark: text(MARK_WORDS[mark]),
          },
        },
      ];
    }),
  );
}

/** What each member owes now, and why their dues were changed in the period. */
async function moneyRows(db: Database, access: Access, { termId }: Period) {
  const [table, orders, changes] = await allIn(db, [
    // What's owed is what's owed now; the term only picks the notes.
    async () => loadOwesTable(db, termId ?? (await termForToday(db))?.id ?? ""),
    async () => storeOrdersOwed(db, access),
    async () =>
      db
        .select({ memberId: memberDues.memberId, note: memberDues.note })
        .from(memberDues)
        .where(termId ? eq(memberDues.termId, termId) : undefined),
  ]);
  return withStoreOrders(table, orders)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((r): ReportRow => ({
      id: r.memberId,
      cells: {
        member: person(r.memberId, r.name, true),
        owes: number(r.owedCents, money(r.owedCents)),
        "next-due": r.nextDue ? day(r.nextDue) : blank,
        dues: number(r.duesCents, money(r.duesCents)),
        fees: number(r.feesCents, money(r.feesCents)),
        "dues-change-note": text(
          changes
            .filter((c) => c.memberId === r.memberId)
            .map((c) => c.note)
            .join("; "),
        ),
      },
    }));
}

/** Everything the viewer may see of one kind of thing in one term. */
export async function reportData(
  db: Database,
  access: Access,
  subject: Subject,
  term: string,
): Promise<ReportData> {
  if (!can(access, "view-reports")) throw new Forbidden();
  if (subject === "members") return memberRows(db, access);
  const money = await seesMoney(db, access);
  const columns = REPORT_COLUMNS[subject]
    .filter((c) => !c.permission || (money && can(access, c.permission)))
    .map(({ key, label, type, screenOnly }) => ({
      key,
      label,
      type,
      ...(screenOnly && { screenOnly }),
    }));
  // Without money, a money report would be a list of members and nothing else.
  if (subject === "money" && !money) return { columns: [], rows: [] };
  const p = await period(db, term);
  if (!p) return { columns, rows: [] };
  const rows =
    subject === "credit"
      ? await creditRows(db, p)
      : subject === "events"
        ? await eventRows(db, p)
        : subject === "attendance"
          ? await attendanceRows(db, access, p)
          : await moneyRows(db, access, p);
  const known = new Set(columns.map((c) => c.key));
  return {
    columns,
    rows: rows.map((r) => ({
      id: r.id,
      cells: Object.fromEntries(
        Object.entries(r.cells).filter(([key]) => known.has(key)),
      ),
    })),
  };
}

/** Refuses a definition that shows or filters by a column the viewer can't see. */
export function refuseHidden(definition: Definition, data: ReportData) {
  const known = new Set(data.columns.map((c) => c.key));
  const asked = [
    ...definition.columns,
    ...definition.filters.rows.map((r) => r.column).filter(Boolean),
    ...(definition.chart
      ? [definition.chart.shows, definition.chart.forEach]
      : []),
  ];
  if (asked.some((key) => !known.has(key))) throw new Forbidden();
}

/** The chosen columns and the rows the filters keep. */
export async function runReport(
  db: Database,
  access: Access,
  definition: Definition,
): Promise<ReportData> {
  const data = await reportData(
    db,
    access,
    definition.subject,
    definition.term,
  );
  refuseHidden(definition, data);
  return {
    columns: definition.columns.map((key) =>
      data.columns.find((c) => c.key === key)!,
    ),
    rows: filterRows(data, definition.filters, now().getTime()),
  };
}

export type SavedReport = Definition & {
  id: string;
  name: string;
  shared: boolean;
  /** Whether the viewer saved it. */
  mine: boolean;
  /** Whether the viewer may change, rename or delete it. */
  canChange: boolean;
  ownerName: string;
  /** The day it was saved, "YYYY-MM-DD" in the chapter. */
  savedOn: string;
};

/**
 * The viewer's own reports and every shared one, newest first. A report on
 * money is only for those who may see money.
 */
export async function listSavedReports(
  db: Database,
  access: Access,
  id?: string,
): Promise<SavedReport[]> {
  if (!can(access, "view-reports")) throw new Forbidden();
  const [rows, { timeZone }, withMoney] = await allIn(db, [
    async () =>
      db
        .select({
          report: savedReports,
          owner: { ...memberNameColumns, deletedAt: members.deletedAt },
        })
        .from(savedReports)
        .innerJoin(members, eq(members.id, savedReports.memberId))
        .where(
          and(
            or(
              eq(savedReports.memberId, access.memberId),
              eq(savedReports.shared, true),
            ),
            id ? eq(savedReports.id, id) : undefined,
          ),
        )
        .orderBy(desc(savedReports.createdAt), desc(savedReports.id)),
    async () => getChapterSettings(db),
    async () => seesMoney(db, access),
  ]);
  return rows
    .filter(({ report }) => report.subject !== "money" || withMoney)
    .map(({ report, owner }) => {
      const mine = report.memberId === access.memberId;
      return {
        id: report.id,
        name: report.name,
        subject: report.subject as Subject,
        term: report.term,
        columns: report.columns as string[],
        filters: report.filters as Definition["filters"],
        view: report.view as Definition["view"],
        chart: (report.chart as Definition["chart"]) ?? undefined,
        shared: report.shared,
        mine,
        canChange: mine || access.isAdmin,
        ownerName: owner.deletedAt ? FORMER_MEMBER : memberName(owner),
        savedOn: formatChapterTime(report.createdAt, timeZone, "yyyy-MM-dd"),
      };
    });
}
