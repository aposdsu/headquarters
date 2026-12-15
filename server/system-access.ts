import { and, eq } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { accounts, admins, members, systemGrants } from "./db/schema.ts";

/** What the system admin can give an admin on top of the admin role. */
export const SEE_THE_SYSTEM_PAGE = "see-the-system-page";

/** Whether a member is an admin the system admin gave the System page. */
export async function memberSeesSystemPage(
  db: Database,
  memberId: string,
): Promise<boolean> {
  const [granted] = await db
    .select({ memberId: admins.memberId })
    .from(admins)
    .innerJoin(systemGrants, eq(systemGrants.memberId, admins.memberId))
    .where(
      and(
        eq(admins.memberId, memberId),
        eq(systemGrants.permission, SEE_THE_SYSTEM_PAGE),
      ),
    );
  return Boolean(granted);
}

/**
 * Whether an account may open the System page: the system admin login, or an
 * admin the system admin gave "see the System page". Taking the admin role
 * away takes the page away too, whatever grant rows remain.
 */
export async function canSeeSystemPage(
  db: Database,
  accountId: string,
): Promise<boolean> {
  const [account] = await db
    .select({ isSystemAdmin: accounts.isSystemAdmin })
    .from(accounts)
    .where(eq(accounts.id, accountId));
  if (!account) return false;
  if (account.isSystemAdmin) return true;
  const [member] = await db
    .select({ id: members.id })
    .from(members)
    .where(eq(members.accountId, accountId));
  return member ? memberSeesSystemPage(db, member.id) : false;
}
