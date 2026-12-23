import { inArray } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { members } from "../db/schema.ts";

/** Holds these members' rows, in id order so two changes can't deadlock. */
export async function lockMembers(tx: Database, memberIds: readonly string[]) {
  if (!memberIds.length) return;
  await tx
    .select({ id: members.id })
    .from(members)
    .where(inArray(members.id, [...memberIds]))
    .orderBy(members.id)
    .for("update");
}

/**
 * Which of these members are still in the chapter, and holds them there until
 * the change is saved: removing one waits for it, and it waits for a removal
 * being saved. Someone already removed is held too, since their account can
 * still be deleted. The caller locks any event first, as removing does, so the two
 * never wait on each other.
 */
export async function holdMembership(
  tx: Database,
  memberIds: readonly string[],
): Promise<string[]> {
  const rows = await tx
    .select({ id: members.id, removedAt: members.removedAt })
    .from(members)
    .where(inArray(members.id, [...memberIds]))
    .orderBy(members.id)
    .for("share");
  return rows.filter((r) => !r.removedAt).map((r) => r.id);
}
