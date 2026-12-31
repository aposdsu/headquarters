import { notFound } from "next/navigation";
import { and, asc, gte, lte } from "drizzle-orm";
import { subDays, format } from "date-fns";
import { TZDate } from "@date-fns/tz";
import { timeZoneSummary } from "@/lib/time-zones";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday, formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { members, terms } from "@/server/db/schema";
import { requireFeature } from "@/server/features/page";
import {
  auditTypesFor,
  getAuditEntry,
  listAuditLog,
  type AuditEntry,
} from "@/server/audit-log";
import {
  AUDIT_GROUPS,
  AUDIT_SORTS,
  AUDIT_VERBS,
  DEVELOPER,
  FIRST_DIRECTION,
  HQ,
  isDateChoice,
  SYSTEM_ADMIN,
  VERB_LABELS,
  type DateChoice,
} from "@/server/audit-kinds";
import { auditWords, fullTime, shortTime } from "@/server/audit-rows";
import {
  memberName,
  memberNameColumns,
  memberNameSql,
} from "@/server/members/name";
import { getPreference } from "@/server/preferences";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { NoPermission } from "../../settings/frame";
import { AuditView, type AuditRow } from "./audit-view";

// The audit log: every change in HQ, read only. The search, filters, sort,
// grouping and open entry are in the address, so a view can be sent to
// someone; the layout and rows per page are kept for each person.
export const instant = false;

const one = (v: string | string[] | undefined) =>
  typeof v === "string" ? v : undefined;
const oneOf = <T extends string>(list: readonly T[], v: string | undefined) =>
  list.find((x) => x === v);

/** The first and last day a "Dates" choice covers, in the chapter's time zone. */
async function datesFor(
  choice: DateChoice,
  from: string,
  to: string,
  timeZone: string,
) {
  const today = chapterToday(timeZone);
  const back = (days: number) =>
    format(
      subDays(new TZDate(`${today}T12:00:00`, timeZone), days),
      "yyyy-MM-dd",
    );
  switch (choice) {
    case "today":
      return { from: today, to: today };
    case "7d":
      return { from: back(6), to: today };
    case "30d":
      return { from: back(29), to: today };
    case "term": {
      const [term] = await getDb()
        .select({ startsOn: terms.startsOn, endsOn: terms.endsOn })
        .from(terms)
        .where(and(lte(terms.startsOn, today), gte(terms.endsOn, today)));
      return term ? { from: term.startsOn, to: term.endsOn } : {};
    }
    case "custom":
      return { from: from || undefined, to: to || undefined };
    default:
      return {};
  }
}

export default async function AuditLogPage({
  searchParams,
}: PageProps<"/admin/audit">) {
  await requireFeature("audit-log");
  const params = await searchParams;
  const actor = await getRequestActor();
  const db = getDb();
  const filters = {
    search: one(params.q) ?? "",
    person: one(params.person) ?? "",
    action: oneOf(AUDIT_VERBS, one(params.action)) ?? "",
    type: one(params.type) ?? "",
    dates: (() => {
      const d = one(params.dates) ?? "any";
      return isDateChoice(d) ? d : "any";
    })(),
    from: one(params.from) ?? "",
    to: one(params.to) ?? "",
    record: one(params.record) ?? "",
  };
  const sortBy = oneOf(AUDIT_SORTS, one(params.sort)) ?? "time";
  const dir =
    oneOf(["asc", "desc"] as const, one(params.dir)) ?? FIRST_DIRECTION[sortBy];
  const page = Math.max(1, Number(one(params.page)) || 1);
  const show = Math.min(500, Math.max(0, Number(one(params.show)) || 0));
  const openId = one(params.entry) ?? null;

  const [types, { timeZone }, view, rowsPerPage] = await Promise.all([
    auditTypesFor(db, await getRequestAccess()),
    getChapterSettings(db),
    actor ? getPreference(db, actor, "audit-log-view") : null,
    actor ? getPreference(db, actor, "audit-log-rows") : 50,
  ]);
  const group = oneOf(AUDIT_GROUPS, one(params.group)) ?? view?.group ?? "none";
  const type = types.find((t) => t.value === filters.type)?.value;
  const range = await datesFor(
    filters.dates,
    filters.from,
    filters.to,
    timeZone,
  );
  const query = {
    search: filters.search || undefined,
    personId: filters.person || undefined,
    verb: filters.action || undefined,
    type,
    record: filters.record || undefined,
    ...range,
    sort: sortBy,
    dir,
  };
  const [result, opened] = await Promise.all([
    listAuditLog(db, actor, {
      ...query,
      group,
      page,
      pageSize: rowsPerPage,
      upTo: show > 0 ? show : undefined,
    }),
    openId ? getAuditEntry(db, actor, openId) : null,
  ]);
  // Not allowed: nothing is read. A switch that is off answers not found.
  if (!result.ok) {
    if (result.error === "forbidden") return <NoPermission />;
    notFound();
  }

  const people = await db
    .select({ ...memberNameColumns, deletedAt: members.deletedAt })
    .from(members)
    .orderBy(asc(memberNameSql));
  // Not here: a deleted account, or a record deleted with its cancelled
  // invitation, which leaves no row at all.
  const here = new Set(people.filter((m) => !m.deletedAt).map((m) => m.id));
  const today = now();
  const row = (e: AuditEntry, group = ""): AuditRow => ({
    ...auditWords(e),
    group,
    time: shortTime(e.at, timeZone, today),
    timeFull: fullTime(e.at, timeZone),
    day: formatChapterTime(
      e.at,
      timeZone,
      formatChapterTime(e.at, timeZone, "yyyy") ===
        formatChapterTime(today, timeZone, "yyyy")
        ? "MMM d"
        : "MMM d, yyyy",
    ),
    // The Person filter's own value: a member's id, or who else made it. A
    // member whose account is gone has none.
    personFilter:
      e.actorMemberId ?? (e.actorKind === "member" ? "" : e.actorKind),
    recordKey: `${e.recordType}:${e.recordId}`,
    // Only a member's record opens from here; one that's gone has no page.
    href:
      e.recordType === "member" && here.has(e.recordId)
        ? `/members/${e.recordId}`
        : null,
    recordGone: e.recordType === "member" && !here.has(e.recordId),
    legacy: e.verb === null,
  });
  const rows = result.data.entries.map((e) => row(e, e.group));
  const groupLabel = (key: string) => {
    const first = rows.find((r) => r.group === key);
    if (!first) return key;
    if (group === "day") return first.day;
    if (group === "person") return first.person;
    return first.record;
  };

  return (
    <AuditView
      rows={rows}
      total={result.data.total}
      groups={result.data.groups.map((g) => ({
        ...g,
        label: groupLabel(g.key),
      }))}
      page={page}
      rowsPerPage={rowsPerPage}
      view={{
        rowHeight: view?.rowHeight ?? "compact",
        group,
        columns: view?.columns ?? [],
      }}
      sort={{ by: sortBy, dir }}
      timeZoneLabel={timeZoneSummary(timeZone)}
      people={[
        { value: SYSTEM_ADMIN, label: "System admin" },
        { value: HQ, label: "The app" },
        { value: DEVELOPER, label: "A developer" },
        ...people.map((m) => ({ value: m.id, label: memberName(m) })),
      ]}
      actions={AUDIT_VERBS.map((v) => ({ value: v, label: VERB_LABELS[v] }))}
      types={types}
      filters={{ ...filters, type: type ?? "" }}
      opened={
        opened?.ok && opened.data
          ? {
              entry: row(opened.data.entry),
              others: opened.data.others.map((e) => row(e)),
            }
          : null
      }
      openId={openId}
      range={range}
      showing={show}
    />
  );
}
