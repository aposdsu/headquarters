import { viewMemberProgress } from "@/server/actions/progress";
import { getDb } from "@/server/db";
import type { ProgressRow } from "@/server/progress";
import { getRequestActor } from "@/server/request";

/** The signed-in member's progress this term; null while it's switched off for them. */
export async function ownProgress(): Promise<ProgressRow[] | null> {
  const actor = await getRequestActor();
  const result = await viewMemberProgress(getDb(), actor, {
    memberId: actor?.memberId,
  });
  return result.ok ? result.data : null;
}
