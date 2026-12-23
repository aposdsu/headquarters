import { and, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { members } from "../db/schema.ts";
import { can, type Access } from "../permissions/check.ts";
import { givingStatuses } from "../permissions/givers.ts";
import { loadNamesOrFormer } from "./name.ts";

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

/** An address someone was shown and said is right. */
export type CheckedAddress = Pick<AddressToCheck, "memberId" | "email">;

const seen = z
  .array(z.object({ memberId: z.uuid(), email: z.string().max(254) }))
  .max(3000);

/** For an action called from a screen that can ask: what it has asked already. */
export function askAbout(checked: unknown) {
  const parsed = seen.safeParse(checked);
  return { askFirst: true, checked: parsed.success ? parsed.data : [] };
}

/**
 * The same for restoring someone, which asks only when it gives them a status
 * that lets them change permissions.
 */
export async function askAboutStatus(
  db: Database,
  accountTypeId: unknown,
  checked: unknown,
) {
  const lets =
    typeof accountTypeId === "string" &&
    (await givingStatuses(db)).has(accountTypeId);
  return lets ? askAbout(checked) : undefined;
}

/** Who to store as having corrected an address: nobody, for someone who can change permissions. */
export const correctedBy = (access: Access) =>
  can(access, "change-permissions") ? null : access.memberId;

/** Which of these people have an address to check first, less the ones already checked. */
export async function addressesToCheck(
  db: Database,
  memberIds: readonly string[],
  checked: readonly CheckedAddress[] = [],
): Promise<AddressToCheck[]> {
  if (memberIds.length === 0) return [];
  const found = await db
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
  const rows = found.filter(
    (r) =>
      !checked.some(
        (c) =>
          c.memberId === r.id &&
          c.email.toLowerCase() === r.email!.toLowerCase(),
      ),
  );
  const names = await loadNamesOrFormer(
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
