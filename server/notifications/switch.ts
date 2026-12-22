import type { Database } from "../db/index.ts";
import { forcedSwitch, isOn, switchState } from "../features/check.ts";
import { loadAccess } from "../permissions/check.ts";

/**
 * Of these members, the ones the "notifications" feature switch is on for.
 * Work that tells many members something asks here, since no request is
 * made as any one of them.
 */
export async function withNotificationsOn(
  db: Database,
  memberIds: string[],
): Promise<string[]> {
  if (memberIds.length === 0) return [];
  if (await isOn(db, "notifications", null)) return memberIds;
  // Off for everyone, or on for some people only.
  if (
    forcedSwitch("notifications") !== null ||
    (await switchState(db, "notifications")) !== "some"
  ) {
    return [];
  }
  const on: string[] = [];
  for (const id of memberIds) {
    if (await isOn(db, "notifications", await loadAccess(db, id))) on.push(id);
  }
  return on;
}
