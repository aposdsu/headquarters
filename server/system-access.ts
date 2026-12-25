import { and, asc, eq } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { accounts, admins, members, systemGrants } from "./db/schema.ts";
import { loadMemberNames } from "./members/name.ts";

/** What the system admin can give an admin on top of the admin role. */
export const SEE_THE_SYSTEM_PAGE = "see-the-system-page";

/** The Feature switches list and each switch's page. */
export const isSwitchesPath = (pathname: string) =>
  pathname === "/system/feature-switches" ||
  pathname.startsWith("/system/feature-switches/");

export const CHANGE_FEATURE_SWITCHES = "change-feature-switches";

/** Every grant the system admin can give, which taking the admin role ends. */
export const SYSTEM_GRANTS = [SEE_THE_SYSTEM_PAGE, CHANGE_FEATURE_SWITCHES];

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
 * Whether a member's account may open the System page: an admin the system
 * admin gave "see the System page". Taking the admin role away takes the page
 * away too, whatever grant rows remain. System admins sign in apart, and
 * open it through their own session.
 */
export async function canSeeSystemPage(
  db: Database,
  accountId: string,
): Promise<boolean> {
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

/** The admins who have a grant, the longest-standing first. */
export async function loadGrantedAdmins(db: Database, permission: string) {
  const rows = await db
    .select({ memberId: admins.memberId })
    .from(admins)
    .innerJoin(systemGrants, eq(systemGrants.memberId, admins.memberId))
    .where(eq(systemGrants.permission, permission))
    .orderBy(asc(admins.addedAt));
  const names = await loadMemberNames(
    db,
    rows.map((r) => r.memberId),
  );
  return rows.map(({ memberId }) => {
    const { name, initials } = names.get(memberId)!;
    return { memberId, name, initials };
  });
}
