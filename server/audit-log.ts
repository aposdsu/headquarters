import {
  and,
  eq,
  gte,
  isNull,
  lt,
  ne,
  notLike,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterDayStart } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import { auditLog, members } from "./db/schema.ts";
import type { ActionResult, Actor } from "./actions/define.ts";
import { familySight } from "./family-sight.ts";
import { isOn } from "./features/check.ts";
import { notOnReportsAbout } from "./messages/reports.ts";
import { memberNameSql } from "./members/name.ts";
import { can, loadAccess, type Access } from "./permissions/check.ts";
import { LONG_LIST_PAGE_SIZES } from "./table-preferences.ts";
import {
  AUDIT_GROUPS,
  AUDIT_SORTS,
  AUDIT_TYPES,
  AUDIT_VERBS,
  FIRST_DIRECTION,
  DEVELOPER,
  HQ,
  SYSTEM_ADMIN,
  withoutActor,
  type ActorKind,
  type ActorRole,
  type AuditGroup,
  type AuditSort,
  type AuditVerb,
} from "./audit-kinds.ts";

// Reading the audit log. Like an action it checks who is asking, the
// `audit-log` switch and the permission, but it changes nothing and writes no
// entry of its own (its download is an action, and writes one).

/** The types someone can filter by: none of a feature that's off for them. */
export async function auditTypesFor(
  db: Database,
  access: Access | null,
): Promise<{ value: string; label: string }[]> {
  const types: { value: string; label: string }[] = [];
  for (const type of AUDIT_TYPES) {
    if (type.feature && !(await isOn(db, type.feature, access))) continue;
    types.push({ value: type.value, label: type.label });
  }
  return types.sort((a, b) => a.label.localeCompare(b.label));
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// A bad filter in the address is dropped rather than refused, so a mistyped
// link still shows the log.
const query = z.object({
  search: z.string().trim().max(200).optional().catch(undefined),
  personId: z
    .union([
      z.uuid(),
      z.literal(SYSTEM_ADMIN),
      z.literal(HQ),
      z.literal(DEVELOPER),
    ])
    .optional()
    .catch(undefined),
  verb: z.enum(AUDIT_VERBS).optional().catch(undefined),
  type: z
    .enum(AUDIT_TYPES.map((t) => t.value) as [string, ...string[]])
    .optional()
    .catch(undefined),
  // One record's changes, as "type:id".
  record: z
    .string()
    .max(200)
    .regex(/^[a-z][a-z0-9-]*:.+$/)
    .optional()
    .catch(undefined),
  from: day.optional().catch(undefined),
  to: day.optional().catch(undefined),
  sort: z.enum(AUDIT_SORTS).catch("time"),
  dir: z.enum(["asc", "desc"]).optional().catch(undefined),
  group: z.enum(AUDIT_GROUPS).catch("none"),
  page: z.number().int().min(1).catch(1),
  pageSize: z
    .number()
    .int()
    .refine((n) => (LONG_LIST_PAGE_SIZES as readonly number[]).includes(n))
    .catch(50),
  // The first `upTo` entries in one go, for the phone's "Show more".
  upTo: z.number().int().min(1).max(500).optional().catch(undefined),
});

/** What the address asked for; anything that doesn't fit is dropped. */
export type AuditQuery = Partial<Record<keyof z.output<typeof query>, unknown>>;

export type AuditEntry = {
  id: string;
  at: Date;
  actorMemberId: string | null;
  actorKind: ActorKind;
  /** Which system admin made it, by their name then, when one did and it says. */
  actorName: string | null;
  /** Who made it, in words: a member's name now, or who else did. */
  person: string;
  /** What its maker was then; null on a member's entry from before it was kept. */
  actorRole: ActorRole | null;
  action: string;
  /** Null on entries from before the verb was kept. */
  verb: AuditVerb | null;
  summary: string;
  recordType: string;
  recordId: string;
  recordName: string;
  field: string | null;
  before: string | null;
  after: string | null;
  withheld: boolean;
};

/** An entry in a list, with the key of the group it's in (blank with none). */
export type ListedEntry = AuditEntry & { group: string };

export type AuditPage = {
  entries: ListedEntry[];
  total: number;
  /** With a grouping, each group's key and how many entries match in it. */
  groups: { key: string; count: number }[];
};

// Entries written by code from before the actor kind was recorded have none;
// those named either a member or no one, and no one read as the system admin.
const legacySystemAdmin = and(
  isNull(auditLog.actorKind),
  isNull(auditLog.actorMemberId),
)!;
export const actorKindOf = (e: {
  actorKind: ActorKind | null;
  actorMemberId: string | null;
}): ActorKind => e.actorKind ?? (e.actorMemberId ? "member" : "system-admin");

const actorMember = alias(members, "actor_member");
const actorNameSql = sql<string>`btrim(coalesce(nullif(btrim(${actorMember.preferredFirstName}), ''), btrim(${actorMember.firstName})) || ' ' || btrim(${actorMember.lastName}))`;

/** Who made it, in words, as the Person column shows and sorts it. */
const personSql = sql<string>`coalesce(${actorNameSql}, ${auditLog.actorName}, case ${auditLog.actorKind} when 'hq' then 'The app' when 'developer' then 'A developer' else 'System admin' end)`;

// A member by the name they have now, so entries from before a correction
// don't keep the old one.
const recordNameSql = sql<string>`coalesce(${memberNameSql}, ${auditLog.recordName})`;

const quoted = (words: string) => `'${words.replace(/'/g, "''")}'`;
const likeAny = (prefixes: readonly string[]) =>
  prefixes
    .map((p) => `"audit_log"."action" like ${quoted(`${p}%`)}`)
    .join(" or ");

/** The type an entry is filed under, as `typeOf` decides it, in SQL. */
const typeSql = sql.raw(
  `case ${[
    ...AUDIT_TYPES.filter((t) => t.actions?.length).map(
      (t) => `when ${likeAny(t.actions!)} then ${quoted(t.value)}`,
    ),
    ...AUDIT_TYPES.filter((t) => t.recordTypes.length).map(
      (t) =>
        `when "audit_log"."record_type" in (${t.recordTypes.map(quoted).join(", ")}) then ${quoted(t.value)}`,
    ),
  ].join(" ")} else null end`,
);
const typeLabelSql = sql.raw(
  `case ${[
    ...AUDIT_TYPES.filter((t) => t.actions?.length).map(
      (t) => `when ${likeAny(t.actions!)} then ${quoted(t.label)}`,
    ),
    ...AUDIT_TYPES.filter((t) => t.recordTypes.length).map(
      (t) =>
        `when "audit_log"."record_type" in (${t.recordTypes.map(quoted).join(", ")}) then ${quoted(t.label)}`,
    ),
  ].join(" ")} else "audit_log"."record_type" end`,
);

const SORT_SQL: Record<AuditSort, SQL> = {
  time: sql`${auditLog.at}`,
  person: sql`lower(${personSql})`,
  action: sql`${auditLog.verb}`,
  record: sql`lower(${recordNameSql})`,
  type: sql`lower(${typeLabelSql})`,
};

/** What a grouping groups by; one group of everything with none. */
function groupKeySql(group: AuditGroup, timeZone: string): SQL<string> {
  switch (group) {
    case "day":
      return sql<string>`to_char(${auditLog.at} at time zone ${timeZone}, 'YYYY-MM-DD')`;
    case "person":
      return sql<string>`coalesce(${auditLog.actorMemberId}::text, ${auditLog.actorName}, coalesce(${auditLog.actorKind}, 'system-admin'))`;
    case "record":
      return sql<string>`${auditLog.recordType} || ':' || ${auditLog.recordId}`;
    default:
      return sql<string>`''`;
  }
}

/** Who may read the log, and what they're kept from seeing, as a filter. */
async function readable(
  db: Database,
  actor: Actor | null,
): Promise<
  | { ok: true; where: SQL[]; access: Access }
  | { ok: false; error: "not-signed-in" | "not-found" | "forbidden" }
> {
  if (!actor) return { ok: false, error: "not-signed-in" };
  const access = await loadAccess(db, actor.memberId);
  if (!(await isOn(db, "audit-log", access))) {
    return { ok: false, error: "not-found" };
  }
  if (!can(access, "see-the-audit-log"))
    return { ok: false, error: "forbidden" };
  const where: SQL[] = [notOnReportsAbout(actor.memberId)];
  // Someone families or lines are hidden from isn't shown changes to them, nor
  // that there's anything hidden.
  const sight = await familySight(db, actor.memberId);
  if (!sight.families) where.push(notLike(auditLog.action, "families.%"));
  if (!sight.lines) where.push(notLike(auditLog.action, "family-tree.%"));
  if (!sight.families || !sight.lines) {
    where.push(ne(auditLog.action, "chapter-settings.set-what-pnms-see"));
  }
  return { ok: true, where, access };
}

const escapeLike = (words: string) => words.replace(/[\\%_]/g, (c) => `\\${c}`);

function filtersOf(q: z.output<typeof query>, timeZone: string): SQL[] {
  const where: SQL[] = [];
  if (q.search) {
    const pattern = `%${escapeLike(q.search)}%`;
    where.push(
      sql`concat_ws(' ', ${auditLog.id}::text, ${personSql}, ${auditLog.verb}, ${typeLabelSql}, ${recordNameSql}, ${auditLog.field}, ${auditLog.before}, ${auditLog.after}, ${auditLog.summary}) ilike ${pattern}`,
    );
  }
  if (q.personId === SYSTEM_ADMIN) {
    where.push(or(eq(auditLog.actorKind, "system-admin"), legacySystemAdmin)!);
  } else if (q.personId === HQ || q.personId === DEVELOPER) {
    where.push(eq(auditLog.actorKind, q.personId));
  } else if (q.personId) where.push(eq(auditLog.actorMemberId, q.personId));
  if (q.verb) where.push(eq(auditLog.verb, q.verb));
  if (q.type) where.push(sql`${typeSql} = ${q.type}`);
  if (q.record) {
    const at = q.record.indexOf(":");
    where.push(
      eq(auditLog.recordType, q.record.slice(0, at)),
      eq(auditLog.recordId, q.record.slice(at + 1)),
    );
  }
  if (q.from) where.push(gte(auditLog.at, chapterDayStart(q.from, timeZone)));
  if (q.to) where.push(lt(auditLog.at, chapterDayStart(q.to, timeZone, 1)));
  return where;
}

const entryColumns = {
  id: auditLog.id,
  at: auditLog.at,
  actorMemberId: auditLog.actorMemberId,
  actorKind: auditLog.actorKind,
  actorName: auditLog.actorName,
  actorRole: auditLog.actorRole,
  person: personSql,
  action: auditLog.action,
  verb: auditLog.verb,
  summary: auditLog.summary,
  recordType: auditLog.recordType,
  recordId: auditLog.recordId,
  recordName: recordNameSql,
  field: auditLog.field,
  before: auditLog.before,
  after: auditLog.after,
  withheld: auditLog.withheld,
};

type EntryRow = Omit<AuditEntry, "actorKind"> & {
  actorKind: ActorKind | null;
};

const shaped = (e: EntryRow): AuditEntry => ({
  ...e,
  actorKind: actorKindOf(e),
  // A role from before roles were kept is known for everyone but a member.
  actorRole:
    e.actorRole ?? (actorKindOf(e) === "member" ? null : actorKindOf(e)),
  summary: withoutActor(e.summary),
});

export async function listAuditLog(
  db: Database,
  actor: Actor | null,
  raw: AuditQuery = {},
): Promise<ActionResult<AuditPage>> {
  const allowed = await readable(db, actor);
  if (!allowed.ok) return allowed;
  const q = query.parse(raw);
  const { timeZone } = await getChapterSettings(db);
  const filter = and(...allowed.where, ...filtersOf(q, timeZone));
  const limit = q.upTo ?? q.pageSize;
  const offset = q.upTo ? 0 : (q.page - 1) * q.pageSize;
  const rows = await sortedEntries(db, q, filter, timeZone, { limit, offset });
  return {
    ok: true,
    data: {
      entries: rows.entries,
      total: rows.total,
      groups: rows.groups,
    },
  };
}

/**
 * The filtered entries sorted, with grouping applied: entries of a group stay
 * together, and groups come where their first entry would. Each row knows the
 * total, and its group's count, so one query answers all three.
 */
async function sortedEntries(
  db: Database,
  q: z.output<typeof query>,
  filter: SQL | undefined,
  timeZone: string,
  page: { limit: number; offset: number } | null,
): Promise<{
  entries: ListedEntry[];
  total: number;
  groups: { key: string; count: number }[];
}> {
  const dir = sql.raw(q.dir ?? FIRST_DIRECTION[q.sort]);
  const sortBy = SORT_SQL[q.sort];
  const key = groupKeySql(q.group, timeZone);
  // A group is placed where its first entry would be: by its least sort
  // value going up, its greatest going down.
  const rank =
    (q.dir ?? FIRST_DIRECTION[q.sort]) === "asc"
      ? sql`min(${sortBy}) over (partition by ${key})`
      : sql`max(${sortBy}) over (partition by ${key})`;
  const listed = db
    .select({
      ...entryColumns,
      groupKey: sql<string>`${key}`,
      groupCount: sql<number>`count(*) over (partition by ${key})`.mapWith(
        Number,
      ),
      total: sql<number>`count(*) over ()`.mapWith(Number),
    })
    .from(auditLog)
    .leftJoin(
      members,
      and(
        eq(auditLog.recordType, "member"),
        sql`${members.id}::text = ${auditLog.recordId}`,
      ),
    )
    .leftJoin(actorMember, eq(actorMember.id, auditLog.actorMemberId))
    .where(filter)
    .orderBy(
      // A constant can't stand in ORDER BY, so with no grouping the group's
      // place and key are left out.
      q.group === "none"
        ? sql`${sortBy} ${dir} nulls last, ${auditLog.at} desc, ${auditLog.id} desc`
        : sql`${rank} ${dir} nulls last, ${key}, ${sortBy} ${dir} nulls last, ${auditLog.at} desc, ${auditLog.id} desc`,
    );
  const rows = await (page
    ? listed.limit(page.limit).offset(page.offset)
    : listed);
  const groups: { key: string; count: number }[] = [];
  for (const r of rows) {
    if (groups.at(-1)?.key !== r.groupKey) {
      groups.push({ key: r.groupKey, count: r.groupCount });
    }
  }
  let total = rows[0]?.total;
  if (total === undefined) {
    // A page past the end has no rows to carry the total.
    const [counted] = await db
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(auditLog)
      .leftJoin(
        members,
        and(
          eq(auditLog.recordType, "member"),
          sql`${members.id}::text = ${auditLog.recordId}`,
        ),
      )
      .leftJoin(actorMember, eq(actorMember.id, auditLog.actorMemberId))
      .where(filter);
    total = counted?.n ?? 0;
  }
  return {
    entries: rows.map((entry) => {
      const { groupKey, groupCount: _count, total: _total, ...e } = entry;
      return { ...shaped(e), group: groupKey };
    }),
    total,
    groups: q.group === "none" ? [] : groups,
  };
}

/**
 * One entry, with the other changes to its record (newest first), for the
 * entry panel. Null when there's no such entry or the reader can't see it.
 */
export async function getAuditEntry(
  db: Database,
  actor: Actor | null,
  id: string,
): Promise<ActionResult<{ entry: AuditEntry; others: AuditEntry[] } | null>> {
  const allowed = await readable(db, actor);
  if (!allowed.ok) return allowed;
  if (!z.uuid().safeParse(id).success) return { ok: true, data: null };
  const select = (where: SQL | undefined, limit: number) =>
    db
      .select(entryColumns)
      .from(auditLog)
      .leftJoin(
        members,
        and(
          eq(auditLog.recordType, "member"),
          sql`${members.id}::text = ${auditLog.recordId}`,
        ),
      )
      .leftJoin(actorMember, eq(actorMember.id, auditLog.actorMemberId))
      .where(and(...allowed.where, where))
      .orderBy(sql`${auditLog.at} desc, ${auditLog.id} desc`)
      .limit(limit);
  const [entry] = await select(eq(auditLog.id, id), 1);
  if (!entry) return { ok: true, data: null };
  const others = await select(
    and(
      eq(auditLog.recordType, entry.recordType),
      eq(auditLog.recordId, entry.recordId),
      ne(auditLog.id, entry.id),
    ),
    OTHER_CHANGES,
  );
  return {
    ok: true,
    data: {
      entry: shaped(entry),
      others: others.map(shaped),
    },
  };
}

/** How many of a record's other changes the entry panel lists. */
const OTHER_CHANGES = 20;

/** Every entry matching the query, in its order, for the CSV download. */
export async function allAuditEntries(
  db: Database,
  actor: Actor | null,
  raw: AuditQuery = {},
): Promise<ActionResult<AuditEntry[]>> {
  const allowed = await readable(db, actor);
  if (!allowed.ok) return allowed;
  const q = query.parse(raw);
  const { timeZone } = await getChapterSettings(db);
  const filter = and(...allowed.where, ...filtersOf(q, timeZone));
  const { entries } = await sortedEntries(db, q, filter, timeZone, null);
  return { ok: true, data: entries };
}
