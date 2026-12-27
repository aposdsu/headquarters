import {
  and,
  count,
  desc,
  eq,
  gte,
  isNull,
  like,
  lt,
  ne,
  notLike,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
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
import {
  DEVELOPER,
  HQ,
  KINDS,
  SYSTEM_ADMIN,
  withoutActor,
  type ActorKind,
  type Kind,
} from "./audit-kinds.ts";
import { allIn } from "./in-turn.ts";

// Reading the audit log. Like an action it checks who is asking, the
// `audit-log` switch and the permission, but it changes nothing and writes no
// entry of its own.

/** The kinds of change someone can filter by: none of a feature that's off for them. */
export async function auditKindsFor(
  db: Database,
  access: Access | null,
): Promise<{ value: Kind; label: string }[]> {
  const kinds: { value: Kind; label: string }[] = [];
  for (const kind of KINDS) {
    if ("feature" in kind && !(await isOn(db, kind.feature, access))) continue;
    kinds.push({ value: kind.value, label: kind.label });
  }
  return kinds;
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// A bad filter in the address is dropped rather than refused, so a mistyped
// link still shows the log.
const query = z.object({
  personId: z
    .union([
      z.uuid(),
      z.literal(SYSTEM_ADMIN),
      z.literal(HQ),
      z.literal(DEVELOPER),
    ])
    .optional()
    .catch(undefined),
  kind: z
    .enum(KINDS.map((k) => k.value) as [string, ...string[]])
    .optional()
    .catch(undefined),
  from: day.optional().catch(undefined),
  to: day.optional().catch(undefined),
  page: z.number().int().min(1).catch(1),
  pageSize: z.number().int().min(1).max(100).catch(50),
  // The first `upTo` entries in one go, for the phone's "Show more".
  // ponytail: capped at 500 entries; page through with `page` beyond that.
  upTo: z.number().int().min(1).max(500).optional().catch(undefined),
});

export type AuditQuery = Partial<z.input<typeof query>>;

export type AuditEntry = {
  id: string;
  at: Date;
  actorMemberId: string | null;
  actorKind: ActorKind;
  /** Which system admin made it, by their name then, when one did and it says. */
  actorName: string | null;
  summary: string;
  recordType: string;
  recordId: string;
  recordName: string;
};

export type AuditPage = { entries: AuditEntry[]; total: number };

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

export async function listAuditLog(
  db: Database,
  actor: Actor | null,
  raw: AuditQuery = {},
): Promise<ActionResult<AuditPage>> {
  if (!actor) return { ok: false, error: "not-signed-in" };
  const access = await loadAccess(db, actor.memberId);
  if (!(await isOn(db, "audit-log", access))) {
    return { ok: false, error: "not-found" };
  }
  if (!can(access, "see-the-audit-log"))
    return { ok: false, error: "forbidden" };

  const q = query.parse(raw);
  const { timeZone } = await getChapterSettings(db);
  const kind = KINDS.find((k) => k.value === q.kind);
  const where: SQL[] = [notOnReportsAbout(actor.memberId)];
  // Someone families or lines are hidden from isn't shown changes to them, nor
  // that there's anything hidden.
  const sight = await familySight(db, actor.memberId);
  if (!sight.families) where.push(notLike(auditLog.action, "families.%"));
  if (!sight.lines) where.push(notLike(auditLog.action, "family-tree.%"));
  if (!sight.families || !sight.lines) {
    where.push(ne(auditLog.action, "chapter-settings.set-what-pnms-see"));
  }
  if (q.personId === SYSTEM_ADMIN) {
    where.push(or(eq(auditLog.actorKind, "system-admin"), legacySystemAdmin)!);
  } else if (q.personId === HQ || q.personId === DEVELOPER) {
    where.push(eq(auditLog.actorKind, q.personId));
  } else if (q.personId) where.push(eq(auditLog.actorMemberId, q.personId));
  if (kind) {
    where.push(
      or(...kind.prefixes.map((p) => like(auditLog.action, `${p}%`)))!,
    );
  }
  if (q.from) where.push(gte(auditLog.at, chapterDayStart(q.from, timeZone)));
  if (q.to) where.push(lt(auditLog.at, chapterDayStart(q.to, timeZone, 1)));
  const filter = and(...where);

  const limit = q.upTo ?? q.pageSize;
  const [entries, counted] = await allIn(db, [
    async () =>
      db
        .select({
          id: auditLog.id,
          at: auditLog.at,
          actorMemberId: auditLog.actorMemberId,
          actorKind: auditLog.actorKind,
          actorName: auditLog.actorName,
          summary: auditLog.summary,
          recordType: auditLog.recordType,
          recordId: auditLog.recordId,
          // A member by the name they have now, so entries from before a
          // correction don't keep the old one.
          recordName: sql<string>`coalesce(${memberNameSql}, ${auditLog.recordName})`,
        })
        .from(auditLog)
        .leftJoin(
          members,
          and(
            eq(auditLog.recordType, "member"),
            sql`${members.id}::text = ${auditLog.recordId}`,
          ),
        )
        .where(filter)
        .orderBy(desc(auditLog.at), desc(auditLog.id))
        .limit(limit)
        .offset(q.upTo ? 0 : (q.page - 1) * q.pageSize),
    async () => db.select({ total: count() }).from(auditLog).where(filter),
  ]);
  return {
    ok: true,
    data: {
      entries: entries.map((e) => ({
        ...e,
        actorKind: actorKindOf(e),
        summary: withoutActor(e.summary),
      })),
      total: counted[0]?.total ?? 0,
    },
  };
}
