import type { Database } from "../db/index.ts";
import { audiences, holderKey, type HolderKind } from "../roles.ts";
import { termForToday } from "../terms.ts";

// Nobody gives a role to themselves, so what one person can assign never
// grows their own permissions without a second person agreeing.

const ANOTHER = "\nAnother person who can assign roles has to do it.";

/** Why a role can't be given to oneself, in the words the screen shows. */
export const selfGrantRefusal = {
  role: `You can't assign a role to yourself.${ANOTHER}`,
  admin: `You can't make yourself an admin.${ANOTHER}`,
  through: (holder: string) =>
    `You can't assign a role to ${holder}, because it covers you.${ANOTHER}`,
};

type Holder = { kind: HolderKind; id: string };

/**
 * Whether giving a role to this holder, for a term, would reach `memberId`:
 * they are the member, hold the position, or are in the group, in that term or
 * today's.
 */
export async function reachesGiver(
  db: Database,
  memberId: string,
  holder: Holder,
  termId: string,
): Promise<boolean> {
  if (holder.kind === "member") return holder.id === memberId;
  const today = await termForToday(db);
  for (const id of new Set([termId, today?.id])) {
    if (!id) continue;
    const reached = (await audiences(db, id)).get(holderKey(holder));
    if (reached?.includes(memberId)) return true;
  }
  return false;
}
