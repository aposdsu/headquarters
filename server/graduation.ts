import { asc, isNull } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { accountTypes } from "./db/schema.ts";

// The graduation order: the account types "Graduate members" moves people
// along, and the one it gives them.

export type GraduationOrder = {
  /** In order. */
  accountTypeIds: string[];
  /** The one chosen, else the last in the order; null when there's neither. */
  graduatingTypeId: string | null;
};

export async function getGraduationOrder(
  db: Database,
): Promise<GraduationOrder> {
  const types = await db
    .select({
      id: accountTypes.id,
      place: accountTypes.graduationPlace,
      graduatesTo: accountTypes.graduatesTo,
    })
    .from(accountTypes)
    .where(isNull(accountTypes.deletedAt))
    .orderBy(asc(accountTypes.graduationPlace));
  const accountTypeIds = types.filter((t) => t.place !== null).map((t) => t.id);
  return {
    accountTypeIds,
    graduatingTypeId:
      types.find((t) => t.graduatesTo)?.id ?? accountTypeIds.at(-1) ?? null,
  };
}
