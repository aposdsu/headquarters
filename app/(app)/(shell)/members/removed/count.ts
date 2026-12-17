import type { Database } from "@/server/db";
import { isOn } from "@/server/features/check";
import { countRemoved } from "@/server/members/removal";
import { can, type Access } from "@/server/permissions/check";

/** Officers who remove members or delete accounts see the Removed tab. */
export const seesRemoved = (access: Access) =>
  can(access, "remove-members") || can(access, "delete-an-account");

/** The Removed tab's count, or null when the tab isn't shown to this officer. */
export async function removedTabCount(
  db: Database,
  access: Access,
): Promise<number | null> {
  if (!seesRemoved(access)) return null;
  if (!(await isOn(db, "remove-members", access))) return null;
  return countRemoved(db);
}
