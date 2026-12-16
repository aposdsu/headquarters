import type { ActorKind } from "./audit-kinds.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { auditLog } from "./db/schema.ts";

// Writing an audit entry. Every change writes its entry through here, so
// each one says who made it: a member by id, or which kind of non-member.
// An entry is never left to say "no member" and have the screen guess who.

/** Who made a change: a member, or someone who isn't one. */
export type AuditActor = { memberId: string } | Exclude<ActorKind, "member">;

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
): Promise<void> {
  await tx.insert(auditLog).values({
    at,
    ...(typeof actor === "string"
      ? { actorKind: actor, actorMemberId: null }
      : { actorKind: "member" as const, actorMemberId: actor.memberId }),
    ...entry,
  });
}
