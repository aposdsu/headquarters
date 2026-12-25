import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { admins, members, systemGrants } from "../db/schema.ts";
import { memberName, memberNameColumns } from "../members/name.ts";
import { SYSTEM_GRANTS } from "../system-access.ts";
import {
  defineAction,
  defineSystemAction,
  NotFound,
  type AuditEntry,
} from "./define.ts";
import { refuseDeleted } from "./not-deleted.ts";

// The admin role: every permission, given by name to one person, with no
// term, so hand-overs and the end of a term never touch it. Admins give it
// on the Permissions page; the system admin gives it on its Admins page,
// which is how a new chapter gets its first admins.

const input = z.object({ memberId: z.uuid() }).strict();
type Changed = { id: string; name: string; changed: boolean };

async function nameOf(tx: Database, memberId: string) {
  const [m] = await tx
    .select(memberNameColumns)
    .from(members)
    .where(eq(members.id, memberId));
  if (!m) throw new NotFound("That member");
  return memberName(m);
}

/** Someone already an admin stays as they are, so a repeated add changes nothing. */
async function give(
  tx: Database,
  memberId: string,
  by: { memberId: string } | { systemAdmin: string | null },
): Promise<Changed> {
  await refuseDeleted(tx, [memberId]);
  const name = await nameOf(tx, memberId);
  const made = await tx
    .insert(admins)
    .values({
      memberId,
      ...("memberId" in by
        ? { addedByMemberId: by.memberId }
        : { addedBySystemAdmin: by.systemAdmin }),
    })
    .onConflictDoNothing()
    .returning({ memberId: admins.memberId });
  return { id: memberId, name, changed: made.length > 0 };
}

async function take(tx: Database, memberId: string): Promise<Changed> {
  const name = await nameOf(tx, memberId);
  const gone = await tx
    .delete(admins)
    .where(eq(admins.memberId, memberId))
    .returning({ memberId: admins.memberId });
  if (!gone.length) throw new NotFound("That admin");
  // They leave the lists of who may see the System page and change feature
  // switches, so being made an admin again doesn't bring either back.
  await tx
    .delete(systemGrants)
    .where(
      and(
        eq(systemGrants.memberId, memberId),
        inArray(systemGrants.permission, SYSTEM_GRANTS),
      ),
    );
  return { id: memberId, name, changed: true };
}

const audit =
  (summary: string) =>
  (_input: unknown, m: Changed): AuditEntry | null =>
    m.changed
      ? { summary, recordType: "member", recordId: m.id, recordName: m.name }
      : null;

const GAVE = "Gave the admin role";
const REMOVED = "Removed the admin role";

export const addAdmin = defineAction({
  name: "admins.add",
  input,
  permission: "change-permissions",
  feature: "roles-and-grants",
  permissionGiversCheck: true,
  run: ({ tx, actor, input }) =>
    give(tx, input.memberId, { memberId: actor.memberId }),
  audit: audit(GAVE),
});

export const removeAdmin = defineAction({
  name: "admins.remove",
  input,
  permission: "change-permissions",
  feature: "roles-and-grants",
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: ({ tx, input }) => take(tx, input.memberId),
  audit: audit(REMOVED),
});

export const addAdminAsSystemAdmin = defineSystemAction({
  name: "admins.add",
  input,
  permissionGiversCheck: true,
  run: ({ tx, input, by }) => give(tx, input.memberId, { systemAdmin: by }),
  audit: audit(GAVE),
});

export const removeAdminAsSystemAdmin = defineSystemAction({
  name: "admins.remove",
  input,
  lastAdminCheck: true,
  run: ({ tx, input }) => take(tx, input.memberId),
  audit: audit(REMOVED),
});
