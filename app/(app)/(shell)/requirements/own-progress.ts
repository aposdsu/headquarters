import { viewMemberProgress } from "@/server/actions/progress";
import { getDb } from "@/server/db";
import {
  ownProgressSort,
  type ProgressRow,
  type ProgressSort,
} from "@/server/progress";
import { getRequestActor } from "@/server/request";

/**
 * The signed-in member's progress this term, in their chosen order, with
 * that order for the Sort menu; null while it's switched off for them.
 */
export async function ownProgress(): Promise<{
  rows: ProgressRow[];
  sort: ProgressSort;
} | null> {
  const actor = await getRequestActor();
  const db = getDb();
  const result = await viewMemberProgress(db, actor, {
    memberId: actor?.memberId,
  });
  if (!result.ok || !actor) return null;
  return {
    rows: result.data,
    sort: await ownProgressSort(db, actor.memberId),
  };
}
