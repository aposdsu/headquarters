import { and, eq, inArray } from "drizzle-orm";
import { inPace, type Pace } from "../lib/progress-status.ts";
import { allIn } from "./in-turn.ts";
import type { Database } from "./db/index.ts";
import { memberAccountTypes } from "./db/schema.ts";
import { loadMemberNames } from "./members/name.ts";
import { loadPhotoUrls } from "./members/photos.ts";
import {
  requirementProgress,
  type RequirementProgressRow,
} from "./progress.ts";
import { chapterTypes, type Requirement } from "./requirements.ts";

/** One row of a requirement's progress table, with who it's for. */
export type ProgressMember = RequirementProgressRow & {
  name: string;
  initials: string;
  photoUrl: string | null;
  accountTypeId: string | null;
  accountType: string;
};

/** The progress table's rows with each member's name and account type, and the types to filter by. */
export async function loadProgressTable(
  db: Database,
  r: Pick<Requirement, "id" | "termId">,
) {
  const [rows, types] = await allIn(db, [
    () => requirementProgress(db, { requirementId: r.id, termId: r.termId }),
    () => chapterTypes(db),
  ]);
  const ids = rows.map((row) => row.memberId);
  const [names, photos, held] = await allIn(db, [
    () => loadMemberNames(db, ids),
    () => loadPhotoUrls(db, ids, "small"),
    async () =>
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
      photoUrl: photos.get(row.memberId) ?? null,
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

/** What the table's search, Pace and account type filters leave. */
export function filterProgressMembers(
  members: ProgressMember[],
  filters: { search?: string; pace?: Pace; accountTypeId?: string },
) {
  const needle = (filters.search ?? "").trim().toLocaleLowerCase();
  return members.filter(
    (m) =>
      (!needle || m.name.toLocaleLowerCase().includes(needle)) &&
      inPace(m.status, filters.pace ?? "") &&
      (!filters.accountTypeId || m.accountTypeId === filters.accountTypeId),
  );
}
