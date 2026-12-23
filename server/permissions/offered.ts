import type { Database } from "../db/index.ts";
import { isOnForAnyone } from "../features/check.ts";
import type { Feature } from "../features/list.ts";
import type { Permission } from "./list.ts";

/** Permissions that do nothing until a feature is on, and which feature. */
const NEEDS: readonly (readonly [Permission, Feature])[] = [
  ["manage-chapter-chats", "messages"],
];

/**
 * The permissions not to show or offer, because their feature is off for
 * everyone. Roles keep them and the permission check still counts them, so
 * turning the feature on needs no one to be given anything.
 */
export async function hiddenPermissions(
  db: Database,
): Promise<ReadonlySet<Permission>> {
  const hidden = new Set<Permission>();
  for (const [permission, feature] of NEEDS) {
    if (!(await isOnForAnyone(db, feature))) hidden.add(permission);
  }
  return hidden;
}
