import { and, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { members } from "../db/schema.ts";
import { can, type Access } from "../permissions/check.ts";
import { loadMemberNames } from "./name.ts";

// Someone with no account makes theirs from the invitation sent to their
// email. Before letting them change permissions, whoever does it checks an
// address that someone without that permission corrected.

/** Someone whose address to check, as the question shows them. */
export type AddressToCheck = {
  memberId: string;
  name: string;
  firstName: string;
  email: string;
  correctedBy: string;
};

/** Who to store as having corrected an address: nobody, for someone who can change permissions. */
export const correctedBy = (access: Access) =>
  can(access, "change-permissions") ? null : access.memberId;

/** Which of these people have an address to check first. */
export async function addressesToCheck(
  db: Database,
  memberIds: readonly string[],
): Promise<AddressToCheck[]> {
  if (memberIds.length === 0) return [];
  const rows = await db
    .select({
      id: members.id,
      email: members.email,
      by: members.emailCorrectedByMemberId,
    })
    .from(members)
    .where(
      and(
        inArray(members.id, [...memberIds]),
        isNull(members.accountId),
        isNotNull(members.email),
        isNotNull(members.emailCorrectedByMemberId),
      ),
    );
  const names = await loadMemberNames(
    db,
    rows.flatMap((r) => [r.id, r.by!]),
  );
  return rows.map((r) => ({
    memberId: r.id,
    name: names.get(r.id)!.name,
    firstName: names.get(r.id)!.firstName,
    email: r.email!,
    correctedBy: names.get(r.by!)!.name,
  }));
}
