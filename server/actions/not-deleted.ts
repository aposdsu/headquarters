import type { Database } from "../db/index.ts";
import { lockMembers } from "../members/lock.ts";
import { deletedAmong } from "../members/name.ts";
import { NotFound } from "./define.ts";

/**
 * Refuses to give any of these members something once their account is
 * deleted: deleting it took what they had, and a page left open since can't
 * give it back. Their rows are held, so a deletion at the same moment waits, or
 * is seen. Call it before holding anything else.
 */
export async function refuseDeleted(
  tx: Database,
  memberIds: readonly string[],
) {
  await lockMembers(tx, memberIds);
  if ((await deletedAmong(tx, memberIds)).size)
    throw new NotFound("That member");
}
