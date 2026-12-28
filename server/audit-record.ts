import { and, eq } from "drizzle-orm";
import { verbOf, type ActorKind, type AuditVerb } from "./audit-kinds.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { admins, auditLog } from "./db/schema.ts";
import type { Request } from "./first-try.ts";

// Writing an audit entry. Every change writes its entry through here, so
// each one says who made it: a member by id, or which kind of non-member.
// An entry is never left to say "no member" and have the screen guess who.

/**
 * Who made a change: a member, a system admin by their name then (their email
 * until they've given one), or someone else who isn't a member. "system-admin" alone is for code that doesn't know which.
 */
export type AuditActor =
  { memberId: string } | { systemAdmin: string } | Exclude<ActorKind, "member">;

/**
 * The one field a change made, in words. Its values are kept only when
 * they're safe to: a field that holds a password, code, key, setup link, a
 * message's text or a member's contact details says it changed and keeps
 * neither value (`withheld`).
 */
export type AuditChange =
  | { field: string; before?: string | null; after?: string | null }
  | { field: string; withheld: true };

export type AuditRecord = {
  action: string;
  summary: string;
  recordType: string;
  recordId: string;
  recordName: string;
  /** The action's verb, when its name doesn't say it. */
  verb?: AuditVerb;
  change?: AuditChange;
};

function changeColumns(change: AuditChange | undefined) {
  if (!change)
    return { field: null, before: null, after: null, withheld: false };
  if ("withheld" in change) {
    return { field: change.field, before: null, after: null, withheld: true };
  }
  return {
    field: change.field,
    before: change.before ?? null,
    after: change.after ?? null,
    withheld: false,
  };
}

export async function recordAudit(
  tx: Database,
  actor: AuditActor,
  entry: AuditRecord,
  at: Date = now(),
  request?: Request | null,
): Promise<void> {
  const { verb, change, ...words } = entry;
  const row = {
    at,
    ...(typeof actor === "string"
      ? { actorKind: actor, actorMemberId: null, actorRole: actor }
      : "systemAdmin" in actor
        ? {
            actorKind: "system-admin" as const,
            actorMemberId: null,
            actorName: actor.systemAdmin,
            actorRole: "system-admin" as const,
          }
        : {
            actorKind: "member" as const,
            actorMemberId: actor.memberId,
            actorRole: (await isAdmin(tx, actor.memberId))
              ? ("admin" as const)
              : ("member" as const),
          }),
    ...words,
    verb: verb ?? verbOf(entry.action),
    ...changeColumns(change),
  };
  if (request) {
    const written = await tx
      .insert(auditLog)
      .values({ ...row, requestId: request.id, requestHash: request.hash })
      .onConflictDoNothing({ target: [auditLog.action, auditLog.requestId] })
      .returning({ id: auditLog.id });
    if (written.length) return;
    // What the first try made was deleted since, so this one made it again. A
    // try after it is compared with this one.
    await tx
      .update(auditLog)
      .set({ requestId: null, requestHash: null })
      .where(
        and(
          eq(auditLog.action, entry.action),
          eq(auditLog.requestId, request.id),
        ),
      );
  }
  await tx.insert(auditLog).values({
    ...row,
    requestId: request?.id,
    requestHash: request?.hash,
  });
}

async function isAdmin(tx: Database, memberId: string): Promise<boolean> {
  const [row] = await tx
    .select({ memberId: admins.memberId })
    .from(admins)
    .where(eq(admins.memberId, memberId));
  return Boolean(row);
}
