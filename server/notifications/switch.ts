import type { Database } from "../db/index.ts";
import { forcedSwitch, isOn, switchState } from "../features/check.ts";
import type { Feature } from "../features/list.ts";
import { loadAccess } from "../permissions/check.ts";

/**
 * Of these members, the ones this feature switch is on for. Work that tells
 * many members something asks here, since no request is made as any one of
 * them.
 */
export async function withSwitchOn(
  db: Database,
  feature: Feature,
  memberIds: string[],
): Promise<string[]> {
  if (memberIds.length === 0) return [];
  if (await isOn(db, feature, null)) return memberIds;
  // Off for everyone, or on for some people only.
  if (
    forcedSwitch(feature) !== null ||
    (await switchState(db, feature)) !== "some"
  ) {
    return [];
  }
  const on: string[] = [];
  for (const id of memberIds) {
    if (await isOn(db, feature, await loadAccess(db, id))) on.push(id);
  }
  return on;
}

/** Of these members, the ones the "notifications" switch is on for. */
export const withNotificationsOn = (db: Database, memberIds: string[]) =>
  withSwitchOn(db, "notifications", memberIds);
