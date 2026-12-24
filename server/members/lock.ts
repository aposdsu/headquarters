import { inArray } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { members } from "../db/schema.ts";

/**
 * Holds these members' rows, in id order so two changes can't deadlock.
 * "update" also stops anything new from naming them, such as a sign-up.
 * "no key update" lets that through, so two officers acting on each other can
 * both write their entry in the audit log.
 */
export async function lockMembers(
  tx: Database,
  memberIds: readonly string[],
  strength: "update" | "no key update" = "update",
) {
  if (!memberIds.length) return;
  await tx
    .select({ id: members.id })
    .from(members)
    .where(inArray(members.id, [...memberIds]))
    .orderBy(members.id)
    .for(strength);
}

/**
 * Which of these members are still in the chapter, and holds them there until
 * the change is saved: removing one waits for it, and it waits for a removal
 * being saved. Someone already removed is held too, since their account can
 * still be deleted. The caller locks any event first, as removing does, so the two
 * never wait on each other.
 *
 * `skipBusy` leaves out whoever another change is holding, in place of waiting
 * for it: for a change that may hold other members' rows already, and so can't
 * keep to id order.
 */
export async function holdMembership(
  tx: Database,
  memberIds: readonly string[],
  { skipBusy = false }: { skipBusy?: boolean } = {},
): Promise<string[]> {
  const rows = await tx
    .select({ id: members.id, removedAt: members.removedAt })
    .from(members)
    .where(inArray(members.id, [...memberIds]))
    .orderBy(members.id)
    .for("share", skipBusy ? { skipLocked: true } : {});
  return rows.filter((r) => !r.removedAt).map((r) => r.id);
}
