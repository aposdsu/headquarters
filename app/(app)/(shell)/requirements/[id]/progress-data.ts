import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "@/server/db";
import { memberAccountTypes } from "@/server/db/schema";
import { loadMemberNames } from "@/server/members/name";
import { requirementProgress } from "@/server/progress";
import { chapterTypes, type Requirement } from "@/server/requirements";
import type { ProgressMember } from "./progress";

/** The Progress tab's rows with each member's name and account type, and the types to filter by. */
export async function loadProgressTable(db: Database, r: Requirement) {
  const [rows, types] = await Promise.all([
    requirementProgress(db, { requirementId: r.id, termId: r.termId }),
    chapterTypes(db),
  ]);
  const ids = rows.map((row) => row.memberId);
  const [names, held] = await Promise.all([
    loadMemberNames(db, ids),
    ids.length === 0
      ? []
      : db
          .select({
            memberId: memberAccountTypes.memberId,
            accountTypeId: memberAccountTypes.accountTypeId,
          })
          .from(memberAccountTypes)
          .where(
            and(
              eq(memberAccountTypes.termId, r.termId),
              inArray(memberAccountTypes.memberId, ids),
            ),
          ),
  ]);
  const typeOf = new Map(held.map((h) => [h.memberId, h.accountTypeId]));
  const typeName = new Map(types.map((t) => [t.id, t.name]));
  const members: ProgressMember[] = rows.map((row) => {
    const typeId = typeOf.get(row.memberId) ?? null;
    return {
      ...row,
      name: names.get(row.memberId)?.name ?? "",
      initials: names.get(row.memberId)?.initials ?? "",
      accountTypeId: typeId,
      accountType: (typeId && typeName.get(typeId)) || "",
    };
  });
  return {
    members,
    types: types.map((t) => ({ id: t.id, name: t.name })),
    owing: rows.filter((row) => row.target !== null).length,
  };
}
