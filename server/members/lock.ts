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
