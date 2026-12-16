import { and, eq } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { accounts, admins, members, systemGrants } from "./db/schema.ts";

/** What the system admin can give an admin on top of the admin role. */
export const SEE_THE_SYSTEM_PAGE = "see-the-system-page";

/** The Feature switches list and each switch's page. */
export const isSwitchesPath = (pathname: string) =>
  pathname === "/system/feature-switches" ||
  pathname.startsWith("/system/feature-switches/");

export const CHANGE_FEATURE_SWITCHES = "change-feature-switches";

/**
 * Whether a member is an admin the system admin gave this. Taking the admin
 * role away takes it away too, whatever grant rows remain.
 */
async function adminHolds(
  db: Database,
  memberId: string,
  permission: string,
): Promise<boolean> {
  const [granted] = await db
    .select({ memberId: admins.memberId })
    .from(admins)
    .innerJoin(systemGrants, eq(systemGrants.memberId, admins.memberId))
    .where(
      and(
        eq(admins.memberId, memberId),
        eq(systemGrants.permission, permission),
      ),
    );
  return Boolean(granted);
}

/** Whether a member is an admin the system admin gave the System page. */
export const memberSeesSystemPage = (db: Database, memberId: string) =>
  adminHolds(db, memberId, SEE_THE_SYSTEM_PAGE);

/** Whether a member is an admin who may change feature switches. */
export const memberChangesSwitches = (db: Database, memberId: string) =>
  adminHolds(db, memberId, CHANGE_FEATURE_SWITCHES);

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

/**
 * Whether an account is an admin who may change feature switches: what opens
 * the Feature switches pages to a chapter account.
 */
export async function canChangeSwitches(
  db: Database,
  accountId: string,
): Promise<boolean> {
  const [member] = await db
    .select({ id: members.id })
    .from(members)
    .where(eq(members.accountId, accountId));
  return member ? memberChangesSwitches(db, member.id) : false;
}
