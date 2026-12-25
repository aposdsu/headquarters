import { and, eq } from "drizzle-orm";
import type { ActorKind } from "./audit-kinds.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { auditLog } from "./db/schema.ts";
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

export type AuditRecord = {
  action: string;
  summary: string;
  recordType: string;
  recordId: string;
  recordName: string;
};

export async function recordAudit(
  tx: Database,
  actor: AuditActor,
  entry: AuditRecord,
  at: Date = now(),
  request?: Request | null,
): Promise<void> {
  const row = {
    at,
    ...(typeof actor === "string"
      ? { actorKind: actor, actorMemberId: null }
      : "systemAdmin" in actor
        ? {
            actorKind: "system-admin" as const,
            actorMemberId: null,
            actorName: actor.systemAdmin,
          }
        : { actorKind: "member" as const, actorMemberId: actor.memberId }),
    ...entry,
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
