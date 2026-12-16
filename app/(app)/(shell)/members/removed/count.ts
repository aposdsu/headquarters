import type { Database } from "@/server/db";
import { isOn } from "@/server/features/check";
import { countRemoved } from "@/server/members/removal";
import { can, type Access } from "@/server/permissions/check";

/** The Removed tab's count, or null when the tab isn't shown to this officer. */
export async function removedTabCount(
  db: Database,
  access: Access,
): Promise<number | null> {
  if (!can(access, "remove-members")) return null;
  if (!(await isOn(db, "remove-members", access))) return null;
  return countRemoved(db);
}
