import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  memberAccountTypes,
  positionHolders,
  positions,
} from "./db/schema.ts";
import type { Graduation } from "./members/table-view.ts";
import { termsFrom } from "./terms.ts";

// The graduation order: the account types "Graduate members" moves people
// along, one step at a time.

export type GraduationOrder = {
  /** In order. */
  accountTypeIds: string[];
};

export async function getGraduationOrder(
  db: Database,
): Promise<GraduationOrder> {
  const types = await db
    .select({ id: accountTypes.id })
    .from(accountTypes)
    .where(
      and(
        isNull(accountTypes.deletedAt),
        isNotNull(accountTypes.graduationPlace),
      ),
    )
    .orderBy(asc(accountTypes.graduationPlace));
  return { accountTypeIds: types.map((t) => t.id) };
}

/**
 * The status graduating ends at, such as Alumni: how HQ tells former members
 * from current ones. Null while the order has fewer than two.
 */
export async function formerStatus(db: Database): Promise<string | null> {
  const { accountTypeIds } = await getGraduationOrder(db);
  return accountTypeIds.length > 1 ? accountTypeIds.at(-1)! : null;
}

/**
 * The terms members can be graduated for, this one first, and the statuses
 * recorded in them: everyone's, or only these members'.
 */
export async function loadOpenStatuses(
  db: Database,
  currentTermId: string,
  memberIds?: readonly string[],
): Promise<Pick<Graduation, "terms" | "statuses">> {
  const terms = await termsFrom(db, currentTermId);
  const rows = await db
    .select()
    .from(memberAccountTypes)
    .where(
      and(
        inArray(
          memberAccountTypes.termId,
          terms.map((t) => t.id),
        ),
        memberIds && inArray(memberAccountTypes.memberId, [...memberIds]),
      ),
    );
  const statuses: Graduation["statuses"] = {};
  for (const r of rows) {
    (statuses[r.termId] ??= {})[r.memberId] = r.accountTypeId;
  }
  return { terms, statuses };
}

/** Who holds a position in each of these terms. */
export async function loadHolderIds(
  db: Database,
  termIds: readonly string[],
): Promise<{ termId: string; memberId: string }[]> {
  return db
    .selectDistinct({
      termId: positionHolders.termId,
      memberId: positionHolders.memberId,
    })
    .from(positionHolders)
    .innerJoin(positions, eq(positions.id, positionHolders.positionId))
    .where(
      and(
        inArray(positionHolders.termId, [...termIds]),
        isNull(positions.deletedAt),
      ),
    );
}
