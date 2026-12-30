import { notFound } from "next/navigation";
import { asc } from "drizzle-orm";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday, formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { members } from "@/server/db/schema";
import { requireFeature } from "@/server/features/page";
import { auditKindsFor, listAuditLog } from "@/server/audit-log";
import {
  isDateChoice,
  DEVELOPER,
  HQ,
  SYSTEM_ADMIN,
  type DateChoice,
} from "@/server/audit-kinds";
import {
  memberInitials,
  memberName,
  memberNameColumns,
  memberNameSql,
} from "@/server/members/name";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { subDays, format } from "date-fns";
import { timeZoneSummary } from "@/lib/time-zones";
import { TZDate } from "@date-fns/tz";
import { terms } from "@/server/db/schema";
import { and, lte, gte } from "drizzle-orm";
import { NoPermission } from "../../settings/frame";
import { AuditView, type Row } from "./audit-view";

// The audit log: every change in HQ, newest first, read only. The filters
// and the page are in the address, so a filtered view can be shared.
export const instant = false;

const PAGE = 50;
const one = (v: string | string[] | undefined) =>
  typeof v === "string" ? v : undefined;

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
  const person = one(params.person) ?? "";
  const kindParam = one(params.kind) ?? "";
  const datesParam = one(params.dates) ?? "any";
  const dates = isDateChoice(datesParam) ? datesParam : "any";
  const from = one(params.from) ?? "";
  const to = one(params.to) ?? "";
  const page = Math.max(1, Number(one(params.page)) || 1);
  const show = Number(one(params.show)) || 0;

  const db = getDb();
  const kinds = await auditKindsFor(db, await getRequestAccess());
  const kind = kinds.find((k) => k.value === kindParam)?.value;
  const { timeZone } = await getChapterSettings(db);
  const range = await datesFor(dates, from, to, timeZone);
  const result = await listAuditLog(db, await getRequestActor(), {
    personId: person || undefined,
    kind,
    ...range,
    page,
    pageSize: PAGE,
    upTo: show > 0 ? show : undefined,
  });
  // Not allowed: nothing is read. A switch that is off answers not found.
  if (!result.ok) {
    if (result.error === "forbidden") return <NoPermission />;
    notFound();
  }

  const people = await db
    .select({ ...memberNameColumns, deletedAt: members.deletedAt })
    .from(members)
    .orderBy(asc(memberNameSql));
  const names = new Map(people.map((m) => [m.id, m]));
  const whoMade = (e: (typeof result.data.entries)[number]): Row["who"] => {
    if (e.actorKind !== "member")
      return { kind: e.actorKind, name: e.actorName };
    // A member with entries can't be deleted, so every member entry has one.
    const m = e.actorMemberId ? names.get(e.actorMemberId) : undefined;
    if (!m) throw new Error(`Audit entry ${e.id} names no member.`);
    return { kind: "member", name: memberName(m), initials: memberInitials(m) };
  };
  const rows: Row[] = result.data.entries.map((e) => ({
    id: e.id,
    when: formatChapterTime(e.at, timeZone, "MMM d, h:mm a"),
    who: whoMade(e),
    summary: e.summary,
    recordKind: e.recordType.replace(/[-_]/g, " "),
    recordName: e.recordName,
    // A deleted account has no profile to open, nor does a cancelled invitation.
    href:
      e.recordType === "member" && names.get(e.recordId)?.deletedAt === null
        ? `/members/${e.recordId}`
        : null,
  }));

  return (
    <AuditView
      rows={rows}
      total={result.data.total}
      page={page}
      pageSize={PAGE}
      timeZoneLabel={timeZoneSummary(timeZone)}
      people={[
        { value: SYSTEM_ADMIN, label: "System admin" },
        { value: HQ, label: "HQ" },
        { value: DEVELOPER, label: "A developer" },
        ...people.map((m) => ({ value: m.id, label: memberName(m) })),
      ]}
      kinds={kinds}
      filters={{ person, kind: kind ?? "", dates, from, to }}
    />
  );
}
